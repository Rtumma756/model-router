# QUALITY-BAR — AI Model Router

Standing rules + proven-good list + regression gate. No fix or update ships
unless the suite is green AND the live flow has had a user-perspective
acceptance test (live browser tap-through + phone test). A green suite with an
untested live flow is unfinished work.

## Standing rules (user-set)

1. **Always free (Dec 4, 2026):** free model tiers only, no paid keys, no
   spending, no capped free minutes, no paywall. Paid models are opt-in
   only (`allowPaid: true` / the in-app toggle) — never the default, never
   silent, always badged "paid — opt-in".
2. **Always do a UAT as a user (Dec 4, 2026):** every build and fix round gets
   a user-perspective acceptance test — live browser tap-through of the real
   flows plus the phone test — before it is called done.
3. **New fixes must never compromise the basics (Dec 3, 2026):** a regression
   suite runs after each fix or update; no update ships unless it is green.
4. **Seamless switching (Dec 4, 2026):** when a model/engine falters, the
   fallback engages seamlessly — no dropped turns, no dead end. Here: a
   provider marked down is skipped at route time; a failed run falls to the
   next model in the chain automatically, with a visible note.
5. **3-step UI (Dec 1, 2026):** simple 3-step process, each step with its own
   background image and interactive animation, plus a sample showing how it
   works. Mobile-fit 390px, no overflow, swipe navigation, less clutter,
   short crisp screens, few words, visuals over paragraphs, clear Next
   options.
6. **User testing (Nov 29, 2026):** verify every feature pulls the right
   values; apply fixes for anything found.
7. **Health never blocks routing:** if the health probe is unreachable, every
   provider reads "unknown" and routing proceeds on cost/quality as normal.
   A CORS failure from a direct browser probe is not downtime — the probe
   runs server-side via `/api/health`.
8. **Keys are BYOK only:** keys live in the browser (localStorage), are sent
   only to the provider the user chose, and are never in the repo, files, or
   chat. The router pick + reasons display with NO key at all.

## Models (free tiers first; prices verified Dec 4, 2026)

- **Text:** Gemini 2.5 Flash-Lite $0.10 in / $0.40 out per 1M tokens;
  Groq gpt-oss-120b $0.15 / $0.60 per 1M; OpenRouter free models $0;
  Mistral free tier $0.
- **Image:** FLUX.1 schnell $0.003/image (bulk/free default); Gemini 2.5
  Flash Image / Nano Banana $0.039/image for quality — retires Mar 15,
  2027, successor Nano Banana 2 Lite $0.034/image.
- **Voice:** Groq Whisper (STT) $0.111/hour audio; Google Cloud TTS
  Standard $4/1M chars, first 4M free monthly (cheap TTS path);
  Groq Orpheus (TTS) $22/1M chars.
- **Paid (opt-in only):** GPT-5, Claude Sonnet 4.5, Gemini 2.5 Pro,
  GPT Image 1, ElevenLabs v3.
- **Routing defaults:** translate → Groq gpt-oss-120b (proven in JusTalk);
  code → strongest free coder (gpt-oss-120b); image → FLUX cheapest /
  Nano Banana best; voice STT → Groq Whisper; voice TTS → Google TTS.

## Proven-good list (regression gate)

1. Router picks: translate → gpt-oss-120b, code → gpt-oss-120b, image
   cheapest → FLUX schnell, image best → Nano Banana, voice STT → Whisper,
   voice TTS → Google TTS.
2. Paid models excluded from every route and every fallback chain by
   default; included only with `allowPaid: true`.
3. Fallback chain: starts with the pick, no duplicates, only models that
   do the task type.
4. Health-down provider is skipped; routing still succeeds via the next
   model; the receipt names the skip. All-down returns a plain-words
   "No route available", never a crash.
5. Unknown health never blocks routing.
6. `score()` honours prefer=cheapest/fastest/best; down and wrong-kind
   models score -Infinity; paid models never score via `score()` alone.
7. Price math: free = $0; FLUX $0.003/image; Nano Banana $0.039/image;
   Google TTS free allowance bills only the excess; Orpheus > Google TTS
   for the same text; text cost = in-tokens × in-rate + out-tokens ×
   out-rate.
8. Receipt covers all four dimensions (uptime, cost, quality, type) and
   names the fallback chain; target language appears for translate.
9. Home renders: 3 steps, health dots, sample strip, no overflow at 390px.
10. Step 1: 7 task-type chips, prompt field, target language for
    Translate, voice job for Voice, prefer chips, paid opt-in toggle.
11. Step 2: route card shows pick + cost + latency + quality tier + four
    reasons + full receipt + fallback chain; alternates list with override;
    price table shows the Dec 4 verified prices incl. the Nano Banana
    retirement note.
12. Step 3 with NO key: route displays, "add a key" state is plain, app
    never crashes; simulated run shows a result + measured cost/latency
    and logs to history.
13. Override works: tapping an alternate swaps the pick and the chain;
    all four reasons re-derive from the new pick — uptime, cost, quality
    and type all name it, never the router's original pick (Dec 5 fix:
    `routeModel()` in router.js is the one place override reasons are
    built; the app never spreads a stale result). The receipt notes
    "Overridden by you".
14. Compare mode renders two models side by side for the same prompt.
15. History logs a run with cost + latency; Clear empties it.
16. Swipe works with pointer (mouse) between steps; drags starting on
    inputs/text fields never navigate.
17. `/api/health` answers with per-provider statuses; any HTTP response
    counts as UP; only network error/timeout counts as DOWN; 60s
    server-side cache.
18. No console/page errors during the full flow.
19. No key is ever in the repo, and no real model call is burned by the
    smoke checks (validation / wrong-method responses only).
20. Start over restores the fresh-load state: Chat chip selected, original
    sample prompt, Step 1, no override, prefer Best, paid opt-in off
    (Dec 5 fix: `resetToInitial()` in app.js). The next route after
    Start over is the router's own pick again.

## Regression gate

- `node tests/regression.mjs` — 106 pure-logic checks (catalogue, routing
  picks, paid exclusion, fallback chain order, health-down skip, score(),
  price math, receipt contents, `routeModel()` override re-derivation,
  swipe helpers).
- `node tests/e2e.spec.mjs` — 45 headless-Chromium checks at 390px (full
  user flows: 3 steps, route with no key, override reasons, Start over
  reset, compare, history, swipe mouse, no overflow, no page errors)
  plus desktop checks.
- `node tests/smoke-live.mjs` — live production checks (homepage + assets
  200, `/api/health` answers with per-provider statuses, no real model
  calls burned).
- `node tests/live-probe.mjs` — headless-Chromium UI probe against
  production (needs `node tests/proxy-relay.mjs` running first for egress).
- Deploy note: `scripts/deploy-vercel.mjs` uploads files over 32KB with
  `upload_file` (by sha) instead of inlining them — a single inlined
  `--arguments-json` trips the 128KB argv cap (`spawn E2BIG`). Files over
  90KB are refused with a plain error instead of silently failing.

## Phone-only items (never claimed verified)

- Real touch swipe on a phone (headless CDP touch is the proxy).
- Real model calls with the user's own keys (BYOK — keys are his to add).
- Voice recording (STT) on iOS Safari (push-to-talk path; headless cannot
  grant a mic).
- True 390px overflow eyeball (cloud browser cannot resize; headless
  390px is the proxy).
