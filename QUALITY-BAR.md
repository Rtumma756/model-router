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
- **New models (Dec 5, 2026 — verified Dec 5):** Gemini 3.8 Flash
  $0.75 / $3.75 per 1M thru Dec 31, 2026, $1.50 / $7.50 from Jan 1,
  2027 — frontier pick for architecture/deep reasoning, free tier
  20 requests/day, resets midnight Pacific; Nemotron 3 Ultra $0 on
  the NVIDIA free trial — volume workhorse, 10,000 requests/day,
  40/min, max 3 concurrent, evaluation-only trial terms; Tinsel
  Alpha $0 in/out in the stealth preview — SMALL model, small edits
  only, never reasoning/architecture/planning, no published
  benchmarks, no named lab, no Zero Data Retention.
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
  Nano Banana best; voice STT → Groq Whisper; voice TTS → Google TTS;
  architecture / deep reasoning → Gemini 3.8 Flash (frontier role);
  bulk code/reasoning → Nemotron 3 Ultra (workhorse role); small-edit
  code → Tinsel Alpha (small-edit role, small edits only).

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
20. Start over restores the fresh-load state: Translate chip selected,
    original sample prompt, Step 1, no override, prefer Best, paid
    opt-in off (Dec 5 fix: `resetToInitial()` in app.js). The next route
    after Start over is the router's own pick again.
21. Boot chip and state agree (Dec 5 fix): a fresh load selects the
    Translate chip — matching boot state.type 'translate' and the
    translate sample prompt — never the Chat chip while the state is
    translate (v1 mismatch).
22. Voice-job picker works (Dec 5 fix): changing `#f-voice-need` updates
    the route. TTS routes to Google Cloud TTS Standard (cheap path) with
    Orpheus as the alternate, the type reason says "text to speech", and
    the Run step offers the TTS model via `callVoice()`.
23. Orchestration (`orchestrate.js`): 4 templates (translate-doc,
    make-ad, research-brief, custom); `previewWorkflow()` routes every
    step before the run with model + all four reasons + cost/latency;
    `runWorkflow()` simulated completes with per-step receipt, measured
    cost/latency and totals; step output feeds the next step.
24. Workflow primitives: sequence chaining, parallel (same task on N
    models, merged — best quality, then cost — with the comparison kept
    in the log), per-step fallback (next model in the chain on failure,
    with a plain-words note; a step whose whole chain fails stops the
    workflow with a plain note), branch (rule on input/output length or
    content; the untaken path is logged as skipped, never silently
    dropped).
25. Custom chain: builds from the 7 task types, validates (empty list or
    unknown type throws), voice steps default to STT; runs simulated end
    to end.
26. Workflows UI: mode switch keeps the 3-step flow intact; template
    preview shows per-step routed models + reasons; simulated run shows
    per-step and total cost/latency; run log renders as JSON and exports
    (download + copy); custom-chain builder adds/removes steps and runs
    them; no overflow at 390px in Workflows mode.
27. Orchestration is opt-in and free-first: no paid model routes in any
    workflow by default; simulated runs are labelled simulated and burn
    no key; real runs use the existing BYOK paths; STT steps cannot run
    inside a workflow (live mic belongs to the Single-route Run step) and
    stop the run with a plain-words error instead of failing silently.
28. Workflow preview is always current: opening Custom chain with no
    steps shows the honest empty state ("No steps yet — add steps…"),
    never a previous template's steps; switching templates clears the
    previous run's results, totals, log and export buttons; a custom
    chain with no steps cannot be run (plain message instead).
29. Workflow preview token estimates are real: chained steps estimate
    from the actual workflow input text (outputs stay roughly
    input-sized), so a non-empty step never shows "~0 in / ~1 out".
30. Simulated chained outputs end at a word boundary: truncation backs
    off to the last space and marks the cut with an ellipsis — no word
    is ever cut in half ("Simulat", "fr" fragments are gone).
31. One label, everywhere: the header button reads "API keys" on screen
    and in the accessibility tree (matches the keys sheet).
32. `truncateAtWord` is exported from orchestrate.js for reuse and is
    covered by regression checks.
33. Unification — one execution engine: `runTask()` is a one-step
    workflow through the same `runWorkflow()` executor — same routing
    via `route()` / `routeModel()` (including the user's override pick),
    same fallback chain, same measured cost/latency, same run-log
    shape. `onAttempt` fires on each handover; a pre-computed
    `routeOverride` runs exactly the route Step 2 displayed;
    `routeOverride` is ignored for multi-step workflows, which always
    route per step.
34. Unification — one shared record (`jobs.js`): `normalizeJob` /
    `addJob` / `readJobs` / `clearJobs` / `jobTotals`; every run —
    single call or workflow — lands in localStorage
    `model-router-jobs` with the same entry shape (kind, name, status,
    models, cost, latency, steps, fallbacks, full log); newest first,
    capped at 50; the old Step-3 history migrates once into it and the
    legacy key is removed, so there is exactly one record.
35. Unification — Jobs view: a third mode chip alongside Single route
    and Workflows; lists every run newest-first with kind, status,
    model(s), cost, latency and time; a summary roll-up (runs, singles,
    workflows, total cost/latency, fallbacks); View log shows the full
    run-log JSON; Reopen re-renders a workflow log in Workflows mode
    or a single log on Step 3 without logging it twice; Clear history
    removes single jobs only; Clear all jobs empties the record.
36. Unification — single-run behaviour unchanged: the Run step still
    shows the same canned simulated replies, the same measured
    cost/latency and the same fallback note; live-mic STT still records
    from the Single-route Run step only (the real executor records
    there); a whole-chain failure reads as a plain single-call note,
    with no "next step" sentence.
37. Unification — one plug-in: `docs/INTEGRATION.md` documents
    `runTask()` + `runWorkflow()` from one import, the shared jobs
    record (`jobs.js`), and one single-call example per app type
    (JusTalk translate, ad maker image, FusionAI chat) alongside the
    workflow examples. `router.js` and `orchestrate.js` stay
    zero-dependency and usable as standalone modules.
38. Jobs view: no overflow at 390px; no page errors; the 3-step flow
    still routes Translate → Groq after visiting Jobs.
39. Dec 5 phone bug — cache-busting: every local asset URL carries
    `?v=<short commit SHA>` (styles.css, app.js, and the module imports
    for router.js / orchestrate.js / jobs.js), stamped in memory by the
    deploy script per deploy, so a new deployment can never be served
    with an old cached script. The user's phone held a stale cached
    copy and the Jobs tap did nothing; the served page now proves its
    build (`<meta name="build-sha">` agrees with version.json).
40. Dec 5 phone bug — stale-version banner: `version.json` (sha, short,
    builtAt) is written per deploy; on load and on visibility change the
    app fetches it (`cache: 'no-store'`) and, when the live SHA differs
    from the running build's, shows a plain "A newer version of this app
    is available — Refresh to update / Dismiss" prompt. Never an
    auto-reload; dismissing remembers that build only.
41. Dec 5 phone bug — health probe fails fast: `fetchHealth()` aborts
    at 8s (AbortController) into the existing "probe unreachable —
    routing on cost/quality" path, so a stalled probe on a flaky mobile
    connection can never leave the health dots on "Checking…" forever.
42. Dec 5 phone bug — boot hardening: `migrateLegacyHistory()` skips
    corrupt legacy entries per entry (null / string / half-written
    record) and still removes the legacy key, and the boot call is
    wrapped in try/catch, so a bad legacy history record can never kill
    boot or wedge Jobs. A seeded profile with one good entry + corrupt
    junk boots and opens Jobs with the migrated run listed.
43. Dec 5 phone bug — static hero ring: `.anim-ring` (step heroes,
    incl. Jobs) no longer animates. It was an endlessly spinning ring
    identical to a loading spinner, so on an empty Jobs view the user
    read it as "still loading". Same shape and colours, no rotation,
    no animation — the `@keyframes spin` rule is gone with it.
44. Scenario battery (`scenarios.js`, zero deps): 36 controlled routing
    questions in 9 groups — task variety (10: every task type, translate
    in Spanish/French/German, voice STT + TTS), preference variety (5:
    Best/Cheapest/Fastest/Quality on the same task; image Best vs
    Cheapest differ, text preferences agree because costs are ~$0),
    provider down (4: Gemini down, Groq down, both down, all free down),
    fallback (2: single call + workflow step, first pick fails, chain
    takes over with a handover note), caps (3: $0.10 fits, tiny cap
    falls back to a $0 model, tiny cap on images is a plain no-fit),
    paid (2: default never paid; opted-in paid wins only on merit),
    override (3: re-derives all four reasons; invalid/wrong-kind/unpaid
    refuse with null), edge (3: empty prompt, 200k-char prompt, unknown
    type), workflow (4: per-step reroute with Groq down, parallel legs
    merged best-quality-first, branch short/long legs, STT step stops
    plainly). Every scenario asserts the pick, the fallback chain, all
    four reasons naming the pick, and the cost within any cap.
45. Scenario helpers are honest about their limits: `validateTask()`
    is the plain validation the router itself does not do (the router
    normalises an unknown type to 'chat' and routes an empty prompt);
    `routeWithCap()` finds the cheapest model BY COST, not by score —
    the score-led 'cheapest' preference still favours quality while
    text costs are ~$0 — and says plainly when nothing fits the cap.
46. Scenarios view: a fourth mode chip (Single route · Workflows ·
    Jobs · Scenarios) following the existing mode pattern. One tap runs
    all 36 scenarios, simulated only, and shows a pass/fail table with
    the picked model, fallback chain and cost per scenario; a failed
    scenario shows exactly what was expected vs what happened.
47. Running scenarios writes nothing: no jobs in the Jobs view, no
    keys, no history, no real model calls — the battery uses mocked
    health maps, the simulateFailures test plan and a throwing executor
    for the STT case (same plain-words error as the app's workflow
    executor). Purity is pinned by repo checks on the module source.
48. New models (Dec 5, 2026): Gemini 3.8 Flash (frontier role,
    20/day cap, midnight-Pacific reset, Jan 1 2027 price rise in the
    note), Nemotron 3 Ultra (workhorse role, 10,000/day, 40/min, max
    3 concurrent, evaluation-only trial caveat), Tinsel Alpha
    (small-edit role, code-only, no published daily limit, no-ZDR /
    no-benchmark caveats). Specialist roles are task options —
    `architecture` / `bulk` / `smallEdit` — earning a +0.20 score
    bonus, so plain-task picks are unchanged (verified: translate,
    code, chat, summarise, reason still route as before). Tinsel is
    gated: `score()` returns −Infinity without `smallEdit`, and
    `route()` / `routeModel()` refuse it otherwise — it is never the
    pick or in the chain for Reason/architecture/planning, and the
    quality reason says why. A frontier architecture pick gets an
    honest cost reason (it costs more than the cheapest free model —
    quality outranks price here), never the "cheapest that meets the
    bar" sentence.
49. Free-tier limits wired into routing (Dec 5, 2026): `route(task,
    { usage })` skips a model whose daily allowance is used up, names
    the cap in the cost reason (model + "20 requests/day" + "already
    used" + reset), reports it in `skippedCaps`, and excludes it from
    the fallback chain — the next-best free model takes over (Gemini
    20/20 → Nemotron for bulk architecture work; Nemotron
    10,000/10,000 → Groq). At 19/20 Gemini still routes. `routeModel()`
    refuses a forced model whose allowance is used up. `usage.js`
    (zero deps, storage injected) keeps one counter per model per
    provider-day — midnight Pacific for Gemini, UTC day otherwise —
    records one use per completed run (simulated runs count), and
    resets only the local demo counters. The demo shows remaining
    allowance per model with limits + caveats, a "+1 use" control to
    drive a cap to its edge, and a Reset demo usage button; runs
    record usage, reopening a job does not. The Scenarios battery
    covers the limits in 7 scenarios (L01–L07) for 43 total.
50. ERNIE 5.5 Flash (Dec 5, 2026) — the verified translation base
    from the OpenRouter phase-2 live test: 6/6 clean meaning-based
    Telugu/Hindi turns at max_tokens 1000, 1.2–3.3 s/turn. It is a
    reasoning model, so the call needs max_tokens 1000 and a strict
    output-only prompt (at 300 tokens the reasoning budget starves
    the answer — 2 of 6 empty; Nemotron Lightning is out for
    translate for the same reason, empty on 3 of 6 even at 1000).
    In the catalogue it is translate-only, quality 5/5, $0,
    freeLimits 1,000/day, 20/min, resets midnight UTC — second in
    the translate chain behind Groq (Groq is faster at ~450 ms), so
    plain-task picks are unchanged. Groq down reroutes translate to
    ERNIE (D02/D03/F01/F02/W01 updated); a 200k-char prompt now
    routes to ERNIE at $0.00 (E02); ERNIE's cap exhausted with Groq
    down hands translate to Flash-Lite with the 1,000/day cap named
    (L07). Gemma is throttled upstream (5/6 429) and StepFun is dead
    (404, no provider) — neither is in the catalogue for translate.

## Regression gate

- `node tests/regression.mjs` — 223 pure-logic checks (catalogue, routing
  picks, paid exclusion, fallback chain order, health-down skip, score(),
  price math, receipt contents, `routeModel()` override re-derivation,
  swipe helpers, plus orchestration: templates, preview, simulated runs,
  parallel merge, branch paths, per-step fallback, custom-chain
  validation, log helpers, preview token estimates, word-boundary
  truncation, `runTask()` one-step runs, override + `routeOverride` +
  `onAttempt`, and the `jobs.js` shared record: normalise, add/read/
  clear, totals, legacy migration, cap, corrupt-entry migration; plus
  static CSS checks that the hero ring carries no spin animation;
  plus the Dec 5 models: catalogue entries, role bonuses, cap skips
  with cap-naming reasons, `routeModel()` cap/small-edit refusals,
  and the `usage.js` counters: per-day buckets, midnight-Pacific vs
  UTC day, record/reset/remaining, corrupt-storage hardening, and
  orchestration honouring caps + roles per step).
- `node tests/scenarios.test.js` — 110 checks: the 43-scenario battery
  all passing (structure, group coverage, purity guards, helper
  behaviour, every scenario's pass/fail with its evidence).
- `node tests/e2e.spec.mjs` — 124 headless-Chromium checks at 390px (full
  user flows: 3 steps, route with no key, override reasons, Start over
  reset, compare, history, swipe mouse, no overflow, no page errors;
  boot-chip agreement; voice-picker TTS routing; Workflows mode —
  template previews, simulated runs, run-log export, custom chain;
  empty custom-chain preview, template-switch result clearing,
  preview token counts, whole-word simulated outputs, "API keys"
  button label; Jobs view — 1 single + 3 workflow jobs, summary
  roll-up, view log, reopen both kinds, clear-history keeps workflow
  jobs, clear-all empties the record; hero ring is static by computed
  style; stale-version banner hidden on a
  dev build; a seeded profile with corrupt legacy history boots and
  opens Jobs with the migrated run; Scenarios mode — 4 mode chips, run
  all 43 green in-page, down-provider / fallback / paid / limits rows
  visible, running scenarios writes no jobs; free-tier limits — usage
  table lists the three new models with limits + caveats, architecture
  routes to Gemini 3.8 Flash, +1 use × 20 reroutes the exhausted cap
  to Nemotron with the cap named, reset restores Gemini, small-edit
  code routes to Tinsel, planning never picks Tinsel, bulk code routes
  to Nemotron, compare lists the three new models)
  plus desktop checks.
- `node tests/smoke-live.mjs` — 40 live production checks (homepage + assets
  200, `/api/health` answers with per-provider statuses, no real model
  calls burned; cache-busting `?v=<sha>` on app.js + styles.css, build
  SHA meta agrees with version.json, stale-version banner markup,
  served app.js aborts a stalled health probe and guards the legacy
  migration at boot; served styles.css carries no spin animation;
  served scenarios.js 200 + Scenarios chip + app.js imports it;
  served usage.js 200 + allowance API; served router.js carries the
  three new models with freeLimits + the role gate; homepage has the
  usage table + reset control; served app.js imports usage.js).
- `node tests/live-probe.mjs` — 83 headless-Chromium UI checks against
  production (needs `node tests/proxy-relay.mjs` running first for egress):
  3 steps, route with no key, override, compare, history, swipe, health,
  boot-chip agreement, voice-picker TTS routing, Workflows mode
  (template previews, simulated runs, run-log export, custom chain;
  empty custom-chain preview, template-switch result clearing,
  preview token counts, whole-word simulated outputs, "API keys"
  button label; Jobs view — 1 single + 3 workflow jobs, summary,
  view log, reopen single job; hero ring static live by computed style;
  live build SHA agreement + `?v=` asset
  URLs + banner hidden on the current build; seeded corrupt legacy
  history boots and opens Jobs with the migrated run; a stalled health
  probe fails fast into the unreachable path; Scenarios mode runs all 43
  green live, down-provider scenario D02 reroutes in the UI, running
  scenarios writes no jobs live, single-route flow still picks Groq
  gpt-oss-120b for Translate live; free-tier limits — usage table lists
  the three new models with limits + caveats, architecture routes to
  Gemini 3.8 Flash, +1 use × 20 reroutes the exhausted cap to Nemotron
  with the cap named in the reasons, reset restores Gemini, small-edit
  code routes to Tinsel, planning never picks Tinsel, and the demo is
  left clean (usage reset, jobs cleared)).
- Deploy note: `scripts/deploy-vercel.mjs` uploads files over 32KB with
  `upload_file` (by sha) instead of inlining them — a single inlined
  `--arguments-json` trips the 128KB argv cap (`spawn E2BIG`). Files over
  90KB are refused with a plain error instead of silently failing.

## Phone-only items (never claimed verified)

- Real touch swipe on a phone (headless CDP touch is the proxy).
- Real model calls with the user's own keys (BYOK — keys are his to add).
- Real workflow runs (BYOK) — simulated runs are proven headless; a real
  run needs his keys.
- Voice recording (STT) on iOS Safari (push-to-talk path; headless cannot
  grant a mic).
- STT steps inside a workflow run (live mic belongs to the Single-route
  Run step — see item 27).
- True 390px overflow eyeball (cloud browser cannot resize; headless
  390px is the proxy).
