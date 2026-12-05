# AI Model Router

A shared, pluggable routing module **plus** a standalone demo app.

**The module is the product; the demo is the showcase.**

## The module — `router.js`

Single file, zero dependencies, pure logic (no network, no keys, no DOM).
Works in the browser (ESM import) and in Node.

```js
import { route } from './router.js';
const r = route(
  { type: 'translate', prompt: 'Good morning', targetLanguage: 'Spanish' },
  { allowPaid: false } // default: free tiers only
);
// r.model, r.provider, r.fallbackChain, r.reasons {uptime, cost, quality, type},
// r.costEstimate, r.latencyEstimate, r.qualityTier, r.receipt
```

Routing policy — four dimensions, all explicit in the receipt:

1. **Uptime** — providers marked down in `opts.health` are skipped.
2. **Cost** — free tier first; paid models are opt-in only.
3. **Quality** — per task type; best for translation ≠ best for code.
4. **Type of work** — chat, code, translate, summarise, reason, image, voice.

Also exported: `MODELS`, `PRICING`, `score(model, task, health, prefer)`,
`estimateCost`, `estimateLatency`. See `docs/INTEGRATION.md` for the
copy-paste integration path for JusTalk, FusionAI, and the ad maker.

## The demo app

3-step UI: **Task → Route → Run**. Route shows the pick with reasons on
all four dimensions, alternates you can tap to override, and the price
table the router used (verified Dec 4, 2026). Run does a real call with
your key (BYOK, browser-only) or a simulated run with no key, with
automatic fallback down the chain if the primary fails. Compare mode runs
the same prompt through 2 models. History is a local log (browser only).

Live health: `GET /api/health` probes each provider's model-list endpoint
— any HTTP response counts as UP (401/400/403 prove the endpoint is
alive); only a network error or timeout counts as DOWN. If the probe is
unreachable, routing proceeds on cost/quality — health never blocks routing.

## Tests

```sh
node tests/regression.mjs   # 89 pure-logic checks
node tests/e2e.spec.mjs     # 35 headless-Chromium checks at 390px + desktop
node tests/smoke-live.mjs   # live production checks (no model calls burned)
node tests/live-probe.mjs   # headless UI probe vs production (needs proxy relay first)
```

## Deploy

The Vercel project is NOT Git-linked — `git push` does not deploy.

```sh
node scripts/deploy-vercel.mjs
```

## Standing rules

- **Always free default** — free tiers only; paid models opt-in only.
- **Seamless fallback** — a down provider is skipped; a failed run falls
  to the next model in the chain with a visible note.
- **QUALITY-BAR.md** — regression gate; nothing ships unless green.
- **Keys are BYOK only** — browser localStorage, never in the repo.
