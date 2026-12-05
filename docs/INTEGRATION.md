# Integration guide — AI Model Router

The module is the product; the demo app is the showcase. `router.js` is a
single file, zero dependencies, pure logic: no network calls, no keys, no
DOM. It works in the browser (ESM import) and in Node. Drop it into any
app and call `route()` — existing apps keep working as-is. No forced
migration, no UI rewrites.

## The unified entry point — `runTask()` and `runWorkflow()`

One engine, one log, one jobs record. A single call **is** a workflow
with one step, so both go through the same executor in
`orchestrate.js` — same routing via `route()` / `routeModel()`, same
fallback chain (next model on failure — no dropped turn), same measured
cost/latency, same run-log shape. One import covers both:

```js
import { runTask, runWorkflow } from './orchestrate.js'; // or: https://model-router-rtumma756.vercel.app/orchestrate.js

// ONE CALL — a one-step workflow through the same executor:
const one = await runTask(
  { type: 'translate', prompt: 'Good morning', targetLanguage: 'Spanish' },
  { simulate: true } // default: simulated, clearly labelled, no keys, no real calls
);
// one.kind -> 'single'; one.steps[0].model -> 'gpt-oss-120b'
// one.steps[0].receipt -> the four-dimension receipt for that step
// one.totals -> { costUsd, latencyMs, fallbacks, stepsRun, stepsSkipped }
// one.task -> the task that ran

// A CHAIN — same executor, same log shape:
const chain = await runWorkflow(WORKFLOW_TEMPLATES[0], { input: 'Good morning', simulate: true });
// chain.kind is undefined (workflow); chain.steps -> one record per step.

// Real execution: pass your own executor (BYOK keys stay in the caller):
const real = await runTask(task, { simulate: false,
  executor: async ({ model, task }) => callYourModel(model, task, keyFor(model.provider)) });
// The executor throws on failure and the next model in the chain takes
// over automatically. onAttempt({ step, model, attempt, error }) fires
// on each handover, so the UI can say "Groq failed — trying Gemini…".
// A user override rides along: runTask(task, { override: 'gemini-2.5-flash-lite' })
// routes with routeModel() — the forced model leads the chain and all
// four reasons re-derive from it. Pass routeOverride: <a route() result>
// instead to run exactly the route your UI already displayed.
```

STT keeps its honest limit: a live mic recording belongs to the
Single-route Run step — the demo app's real executor records there. A
workflow executor that cannot record must throw a plain-words error
("Speech-to-text needs a live mic recording — run STT from Single
route → Run instead.") and the run stops at that step instead of
failing silently.

## One shared jobs record — `jobs.js`

Every run lands in the same record, single calls and workflows
together, with the same entry shape. `jobs.js` is zero dependencies,
browser ESM + Node, storage injected (localStorage in the app, a plain
memory object in tests):

```js
import { addJob, readJobs, clearJobs, jobTotals } from './jobs.js';

const entry = addJob(localStorage, one); // or addJob(localStorage, chain)
// entry -> { id, kind: 'single' | 'workflow', name, status, simulated,
//   startedAt, finishedAt, models: [model ids that ran],
//   costUsd, latencyMs, stepsRun, stepsSkipped, fallbacks, log }
// The full run log rides inside entry.log — receipt, per-step results,
// totals — so a Jobs row always links back to its log.
const jobs = readJobs(localStorage); // newest first, capped at 50
jobTotals(jobs); // { runs, singles, workflows, costUsd, latencyMs, fallbacks }
clearJobs(localStorage, 'single'); // only single-kind jobs; omit the kind to clear all
```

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
  usage: { 'gemini-3.8-flash': 12 }, // requests used today, from usage.js (getUsageMap)
});
```

Task options for specialist roles (Dec 5, 2026) — a task can ask for
the model that fits its shape, and the matching role earns a score
bonus (+0.20) so the right specialist wins without changing any
plain-task pick:

```js
route({ type: 'reason', prompt, architecture: true }, {}); // -> gemini-3.8-flash (frontier)
route({ type: 'code', prompt, bulk: true }, {});           // -> nemotron 3 ultra (workhorse, 10,000/day)
route({ type: 'code', prompt, smallEdit: true }, {});      // -> tinsel alpha (small-edit only)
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

## New models (Dec 5, 2026) — free-tier limits wired into routing

Three models joined the catalogue, each carrying its free-tier limits
(`freeLimits` on the entry) and its caveats (`caveats` — shown in the
demo UI next to the limit). Prices verified Dec 5, 2026.

| Model | Free tier | Role | Caveats |
|---|---|---|---|
| Gemini 3.8 Flash (`gemini-3.8-flash`) | 20 requests/day, 5/min, 250K tokens/min, resets midnight Pacific | frontier — architecture / deep reasoning | Price $0.75 in / $3.75 out per 1M thru Dec 31, 2026, then $1.50 / $7.50 from Jan 1, 2027 |
| Nemotron 3 Ultra (`nvidia/nemotron-3-ultra-550b-a55b`) | 10,000 requests/day, 40/min, max 3 concurrent | workhorse — bulk code/reasoning | Free trial terms are evaluation-only — NVIDIA may use prompts to improve models. Also on OpenRouter as `nvidia/nemotron-3-ultra-550b-a55b:free` (50/day, 20/min; 1,000/day after $10 lifetime credits) |
| Tinsel Alpha (`stealth/tinsel-alpha`) | No published daily limit (stealth preview) | small-edit only | Never picked for reasoning, architecture or planning; no published benchmarks, no named lab, no Zero Data Retention. $0 in/out during the stealth preview — no announced end date, no post-stealth pricing |

Routing rules for the three:

- **Gemini 3.8 Flash** ranks high on quality for Code/Reason/
  architecture tasks (`architecture: true` on the task earns the
  frontier role bonus). Its 20/day cap is a first-class routing
  input: once the allowance is used up the router skips it, names the
  cap in the cost reason ("its free tier allows 20 requests/day and
  20 are already used (resets midnight Pacific)"), and falls back to
  the next-best free model — Nemotron for bulk work.
- **Nemotron 3 Ultra** is the volume workhorse (`bulk: true` earns
  the workhorse role bonus): the pick when Gemini's cap is hit or
  the task needs many calls. $0 on the NVIDIA free trial.
- **Tinsel Alpha** is eligible ONLY for small-edit work: the role
  gate (`score()` returns −Infinity without `smallEdit: true`, and
  `route()`/`routeModel()` refuse it otherwise) means it can never
  be the pick for Reason/architecture/planning tasks, and the reasons
  say why ("Small fast model for this small edit — not a frontier
  model.").

## Free-tier limits & usage tracking — `usage.js`

The allowance is real in the demo, not a label. `usage.js` is zero
dependencies, browser ESM + Node, storage injected (localStorage in
the app, a plain memory object in tests):

```js
import { createUsageStore, getUsageMap, recordUse, resetUsage, usageRows } from './usage.js';

const store = createUsageStore(localStorage); // or createUsageStore(null) for memory
// Route with the live allowance — route() stays pure: it takes the
// counts as opts.usage, a plain { modelId: used } map, and never
// touches storage itself.
const r = route(task, { usage: getUsageMap(store) });
// r.skippedCaps -> [{ model, label, cap, used, reset }] when a model
//   was skipped for an exhausted allowance; the cost reason names it.
// After a completed run, record one use of the model that ran it
// (simulated runs count — the demo's allowance IS the demo):
recordUse(store, r.model);
usageRows(store); // [{ id, label, used, limit, remaining, reset, limitText, caveats }]
resetUsage(store); // the demo Reset button — clears local counters only
```

The contract:

- One counter per model per provider-day. The "day" follows the
  model's own reset rule from its `freeLimits`: `midnight-pacific`
  (Gemini — the per-project day ends at midnight Pacific, so
  `dayKeyFor` uses the date in `America/Los_Angeles`) or `daily`
  (UTC day). A model with no `rpd` cap (Tinsel) is never counted.
- `route()` skips a model whose `rpd` allowance is used up and
  reports the skip in `skippedCaps` + the cost reason; the fallback
  chain never lists the exhausted model. `routeModel()` refuses a
  forced model whose allowance is used up (returns null) — the
  caller clears the override and falls back to `route()`, which
  names the cap.
- Reset clears the local demo counters only. The provider's real
  allowance is untouched — the demo cannot spend (or un-spend)
  anything real.
- `freeLimitText(model)` (router.js) renders the plain-words limit
  ("20 requests/day · 5/min · 250K tokens/min · resets midnight
  Pacific") for the UI; `usageRows()` is the per-model row the demo
  table renders (label, used/limit/remaining, reset, caveats).

## Workflows — `orchestrate.js`

`orchestrate.js` is the orchestration layer on top of `router.js`: a
multi-step workflow where EACH step is routed independently through
`route()`, so every step carries its own route receipt, measured
cost/latency, and fallback notes. Zero dependencies, browser ESM + Node,
same style as `router.js`. Existing apps stay untouched — orchestration
is opt-in, on demand.

```js
import { previewWorkflow, runWorkflow, WORKFLOW_TEMPLATES } from './orchestrate.js';

// See every step's routed model + reasons BEFORE running:
const preview = previewWorkflow(WORKFLOW_TEMPLATES[0], { health });
// preview.steps[1] -> { id: 'translate', model: 'gpt-oss-120b',
//   reasons: { uptime, cost, quality, type }, costEstimate, latencyEstimate, receipt, fallbackChain }

// Run it. Simulated by default — clearly labelled, no keys, no real calls:
const log = await runWorkflow(WORKFLOW_TEMPLATES[0], { input: 'Good morning', simulate: true });
// log.steps -> per-step { model, receipt, costUsd, latencyMs, output, fallback: { tried, note } }
// log.totals -> { costUsd, latencyMs, fallbacks, stepsRun, stepsSkipped }
// Real execution: pass your own executor (BYOK keys stay in the caller):
const real = await runWorkflow(def, { input, simulate: false,
  executor: async ({ model, task }) => callYourModel(model, task, keyFor(model.provider)) });
```

Primitives: **sequence** (one step's output feeds the next),
**parallel** (same task on N models, compared and merged — best quality,
then cost), **per-step fallback** (next model in the step's chain on
failure — no dropped turn), **branch** (choose the next step by a simple
rule on the input or the previous step's output, e.g.
`{ when: { source: 'input', minLength: 120 }, goto: 'summarise-long' }`).
A step whose whole chain fails stops the workflow with a plain-words
note — the next step never runs on missing input.

Prebuilt templates: `translate-doc` (extract → translate → review →
final), `make-ad` (copy → image in parallel → voiceover),
`research-brief` (gather → branch on brief length → summarise → draft),
and `custom` — build your own with `buildCustomChain([{ type: 'chat' },
{ type: 'summarise' }])` from Chat, Code, Translate, Summarise, Reason,
Image, Voice. Export a run with `exportLogJSON(log)` /
`formatLogText(log)`.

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

## Single call per app — `runTask()` (one example each)

Routing picks the model; `runTask()` runs it through the same engine
a workflow uses, so the fallback chain, measured cost/latency and log
are identical. One example per app type:

### JusTalk — translate one turn (single call)

```js
import { runTask } from './orchestrate.js';

const log = await runTask(
  { type: 'translate', prompt: heardText, targetLanguage: 'es' },
  { simulate: false, executor: async ({ model, task }) => callJusTalkModel(model, task) });
// log.steps[0].model -> 'gpt-oss-120b' (Groq path, proven in JusTalk).
// If Groq fails mid-call, the next model in the chain takes over —
// log.steps[0].fallback.note says which model took over and why.
// Add it to the shared record: addJob(localStorage, log).
```

### Ad maker — generate one image (single call)

```js
import { runTask } from './orchestrate.js';

const cheap = await runTask({ type: 'image', prompt }, { prefer: 'cheapest', simulate: false,
  executor: async ({ model, task }) => callAdMakerModel(model, task) });
// cheap.steps[0].model -> 'flux-schnell' ($0.003/image).
const quality = await runTask({ type: 'image', prompt }, { prefer: 'best', simulate: false,
  executor: async ({ model, task }) => callAdMakerModel(model, task) });
// quality.steps[0].model -> 'gemini-2.5-flash-image' ($0.039/image).
// NOTE: Nano Banana retires Mar 15, 2027 — successor Nano Banana 2 Lite
// ($0.034/image) is already in the catalogue.
```

### FusionAI — answer one chat (single call)

```js
import { runTask } from './orchestrate.js';

const log = await runTask({ type: 'chat', prompt }, { simulate: false,
  executor: async ({ model, task }) => callFusionModel(model, task) });
// log.steps[0].model -> the free-first pick; log.steps[0].receipt
// explains why in plain words (uptime, cost, quality, type).
// The same call with simulate: true runs without a key, labelled simulated.
```

## Workflows per app — one example each

### JusTalk — translate pipeline as an orchestrated workflow

The live-call translate path becomes one workflow run: hear (STT) →
translate → speak (TTS), each step routed on its own. A failed translate
step falls back down its own chain instead of dropping the turn.

```js
import { runWorkflow, buildCustomChain } from './orchestrate.js';

const justalkPipeline = buildCustomChain([
  { type: 'voice', needs: 'stt', label: 'Hear' },
  { type: 'translate', label: 'Translate', targetLanguage: 'es' },
  { type: 'voice', needs: 'tts', label: 'Speak' },
]);
const log = await runWorkflow(justalkPipeline, { input: heardText, simulate: false,
  executor: async ({ model, task }) => callJusTalkModel(model, task) });
// log.steps[1].model -> 'gpt-oss-120b' (Groq path, proven in JusTalk);
// log.steps[2].model -> 'google-tts-standard' (cheap TTS path).
// NOTE: in the demo app, STT steps cannot run inside a workflow —
// recording needs a live mic, which belongs to the Single-route Run
// step. The executor throws a plain-words error and the workflow stops
// at that step instead of failing silently.
```

### Ad maker — ad pipeline

The ad-maker pipeline as a template: copy → image in parallel → voiceover.
The image step runs FLUX (cheap) and Nano Banana (quality) side by side
and keeps the best, so the user sees the comparison instead of a silent pick.

```js
import { runWorkflow, getTemplate } from './orchestrate.js';

const log = await runWorkflow(getTemplate('make-ad'), { input: adBrief, simulate: false,
  executor: async ({ model, task }) => callAdMakerModel(model, task) });
// log.steps[1] (image) -> legs: flux-schnell + gemini-2.5-flash-image,
//   merged: kept Nano Banana (best quality); also ran FLUX.1 schnell.
// log.steps[2] (voiceover) -> 'google-tts-standard', $0 inside the free allowance.
```

### FusionAI — research brief

A research brief as a workflow: gather → branch on brief length →
summarise → draft. Long briefs take the long-summary path; short ones
skip it, and the log records which path was taken and why.

```js
import { runWorkflow, getTemplate } from './orchestrate.js';

const log = await runWorkflow(getTemplate('research-brief'), { input: topic, simulate: false,
  executor: async ({ model, task }) => callFusionModel(model, task) });
// log.steps[1] (branch) -> note: 'Rule matched (input longer than 120
//   chars → summarise-long) — next step: summarise-long.'
//   The untaken step is logged as 'skipped', never silently dropped.
```

## Prices the router uses (verified Dec 4, 2026; Gemini 3.8 Flash, Nemotron 3 Ultra and Tinsel Alpha verified Dec 5, 2026)

| Model | Price |
|---|---|
| Gemini 2.5 Flash-Lite | $0.10 in / $0.40 out per 1M tokens |
| Groq gpt-oss-120b | $0.15 / $0.60 per 1M tokens |
| Gemini 3.8 Flash | $0.75 / $3.75 per 1M tokens thru Dec 31, 2026 — $1.50 / $7.50 from Jan 1, 2027 |
| Nemotron 3 Ultra | $0 (NVIDIA free trial) |
| Tinsel Alpha | $0 in/out (stealth preview) |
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
