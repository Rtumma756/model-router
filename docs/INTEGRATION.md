# Integration guide — AI Model Router

The module is the product; the demo app is the showcase. `router.js` is a
single file, zero dependencies, pure logic: no network calls, no keys, no
DOM. It works in the browser (ESM import) and in Node. Drop it into any
app and call `route()` — existing apps keep working as-is. No forced
migration, no UI rewrites.

## The one call

```js
import { route } from './router.js'; // or: import { route } from 'https://model-router-rtumma756.vercel.app/router.js';

const r = route(
  { type: 'translate', prompt: 'Good morning', targetLanguage: 'Spanish' },
  { allowPaid: false } // default: free tiers only
);
// r.model          -> 'gpt-oss-120b'
// r.provider       -> 'groq'
// r.fallbackChain  -> ['gpt-oss-120b', 'gemini-2.5-flash-lite', ...]
// r.reasons        -> { uptime, cost, quality, type } — plain sentences
// r.costEstimate   -> { amount, currency: 'USD', unit, note }
// r.latencyEstimate-> { ms, note }
// r.qualityTier    -> 'best' | 'great' | 'good' | 'basic'
// r.receipt        -> plain-words record of WHY this model was picked
```

## Task types

`chat | code | translate | summarise | reason | image | voice`

Voice splits by need: `{ type: 'voice', needs: 'stt' }` → Groq Whisper,
`{ type: 'voice', needs: 'tts' }` → Google Cloud TTS (cheap path).
Translate takes `targetLanguage`.

## Options

```js
route(task, {
  allowPaid: false,                 // default. true = paid models may route (opt-in only)
  prefer: 'best',                   // 'best' | 'cheapest' | 'fastest'
  health: { groq: 'up', gemini: 'down' }, // providers marked 'down' are skipped
});
```

Health comes from `GET /api/health` (serverless, no keys): any HTTP
response counts as UP, only a network error/timeout counts as DOWN.
If the probe is unreachable, pass `{}` — routing proceeds on
cost/quality as normal. Health NEVER blocks routing.

## Other exports

```js
import { MODELS, PRICING, score, estimateCost, estimateLatency } from './router.js';
score(model, task, health, prefer); // higher is better; -Infinity = unusable
estimateCost(model, task);          // { amount, currency, unit, note }
estimateLatency(model, task);       // { ms, note }
```

## User override — `routeModel()`

```js
import { routeModel } from './router.js';

// The user taps an alternate instead of the router's pick:
const r = routeModel('gemini-2.5-flash-lite',
  { type: 'translate', prompt: text, targetLanguage: 'es' }, { health });
// r.model -> 'gemini-2.5-flash-lite', leading the same fallback chain.
// r.reasons -> all four re-derived from the forced pick: uptime, cost,
//   quality and type all name Gemini, never the router's original pick.
// r.overridden -> true; r.receipt starts "Overridden by you: …".
// Returns null when the forced model cannot do the task (wrong kind,
// provider down, paid without opt-in) — then clear the override and
// fall back to route().
```

## Copy-paste per app

### JusTalk — translate (Groq path, proven)

```js
import { route } from './router.js';

async function translate(text, targetLanguage, health) {
  const r = route({ type: 'translate', prompt: text, targetLanguage }, { health });
  // r.model is 'gpt-oss-120b' by default; r.fallbackChain is the
  // seamless-fallback order if the primary fails mid-call.
  for (const modelId of r.fallbackChain) {
    try { return await callGroq(modelId, text, targetLanguage); }
    catch (e) { /* next in chain — no dropped turn */ }
  }
  throw new Error('All models in the chain failed');
}
// Show the user why: r.receipt (uptime, cost, quality, type).
```

### Ad maker — image (cheap default, quality on request)

```js
import { route } from './router.js';

const cheap = route({ type: 'image', prompt }, { prefer: 'cheapest' });
// cheap.model -> 'flux-schnell' ($0.003/image)
const quality = route({ type: 'image', prompt }, { prefer: 'best' });
// quality.model -> 'gemini-2.5-flash-image' ($0.039/image)
// NOTE: Nano Banana retires Mar 15, 2027 — successor Nano Banana 2 Lite
// ($0.034/image) is already in the catalogue as 'gemini-2.5-flash-image-lite'.
```

### FusionAI — chat (free-first fan-out)

```js
import { route, MODELS } from './router.js';

const r = route({ type: 'chat', prompt }, { health: liveHealth });
// r.model is the free-first pick; r.fallbackChain gives the fan-out order.
// To offer the user a choice of free models:
const freeChat = MODELS.filter(m => !m.paid && m.kinds.includes('chat'));
```

## Prices the router uses (verified Dec 4, 2026)

| Model | Price |
|---|---|
| Gemini 2.5 Flash-Lite | $0.10 in / $0.40 out per 1M tokens |
| Groq gpt-oss-120b | $0.15 / $0.60 per 1M tokens |
| OpenRouter free models | $0 |
| Mistral free tier | $0 |
| FLUX.1 schnell | $0.003 / image |
| Gemini 2.5 Flash Image / Nano Banana | $0.039 / image (retires Mar 15, 2027) |
| Nano Banana 2 Lite | $0.034 / image |
| Groq Whisper (STT) | $0.111 / hour of audio |
| Google Cloud TTS Standard | $4 / 1M chars, first 4M free / month |
| Groq Orpheus (TTS) | $22 / 1M chars |

Paid models (GPT-5, Claude Sonnet 4.5, Gemini 2.5 Pro, GPT Image 1,
ElevenLabs v3) are flagged `paid: true` and excluded unless
`allowPaid: true`. They are never the default and never silent.

## Keys

BYOK only. Keys are entered in the browser, stored in localStorage, and
sent only to the provider the user chose. The router itself never sees a
key. Server-side keys are a later step — do not copy keys between Vercel
projects (env-var secrets are write-only).
