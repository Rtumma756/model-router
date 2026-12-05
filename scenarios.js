/* AI Model Router — scenario test battery.
   Zero dependencies. Works in the browser (ESM import) and in Node.
   Pure logic + the simulated executor: no network calls, no keys, no DOM,
   no jobs record, no history — running scenarios never writes a job,
   never touches keys, never spends anything.

   A scenario is one controlled routing question with a plain expected
   answer: { id, group, name, blurb, run }. run() returns a uniform
   outcome — { id, group, name, pass, expected, actual, model, chain,
   costUsd, detail } — so the Scenarios view in the app, the repo test
   and any other app can all render the same table. runScenarios()
   runs the whole battery in order and reports the totals.

   Conditions are controlled, never live: health maps are passed in as
   opts.health (route() takes health via opts — no probe involved), caps
   are applied by routeWithCap(), failures are injected with the
   simulateFailures test plan (runWorkflow() / runTask() only). Nothing
   here calls a real model.

   Groups:
     task       — every task type routes to a free model that can do it
     preference — Best / Cheapest / Fastest / Quality on the same task
     down       — providers down: reroute, never a paid model by surprise
     fallback   — first pick fails, the chain takes over, log says so
     cap        — budget caps: fits, cheapest-free, or plainly nothing fits
     paid       — paid is opt-in only, and only wins on merit when allowed
     override   — a forced pick re-derives all four reasons; bad ones refuse
     edge       — empty prompt, very long prompt, unknown task type
     limits     — free-tier allowances + specialist roles (Dec 5):
                  Gemini cap exhausted → Nemotron takes over with the cap
                  named; ERNIE cap exhausted → Flash-Lite takes over;
                  Tinsel only for small edits, never reasoning
     workflow   — per-step rerouting, parallel legs, branch paths, STT limit
*/

import { route, routeModel, getModel, MODELS, estimateCost, estimateTokens, TASK_TYPES } from './router.js';
import { previewWorkflow, runWorkflow, runTask, getTemplate, buildCustomChain } from './orchestrate.js';

/* The app's own plain-words error for an STT step inside a workflow
   (app.js workflow executor): a live mic belongs to the Single-route
   Run step, so a workflow run stops at the STT step instead of
   failing silently. Scenarios use the same wording, not a paraphrase. */
export const STT_WORKFLOW_ERROR = 'Speech-to-text needs a live mic recording — run STT from Single route → Run instead.';

export const SCENARIO_GROUPS = ['task', 'preference', 'down', 'fallback', 'cap', 'paid', 'override', 'edge', 'limits', 'workflow'];

/**
 * validateTask(task) — plain validation before routing. The router
 * normalises an unknown type to 'chat' and routes an empty prompt
 * happily, so the guard lives here: the battery (and the app) should
 * say plainly what is wrong instead of routing nonsense.
 */
export function validateTask(task) {
  if (!task || typeof task !== 'object') return { ok: false, error: 'No task given — describe the work first.' };
  if (!TASK_TYPES.includes(task.type)) {
    return { ok: false, error: `Unknown task type "${task?.type}". Use one of: ${TASK_TYPES.join(', ')}.` };
  }
  if (typeof task.prompt !== 'string' || task.prompt.trim().length === 0) {
    return { ok: false, error: 'The prompt is empty — write what the model should do first.' };
  }
  return { ok: true };
}

/**
 * routeWithCap(task, opts, capUsd) — route, then enforce a budget cap.
 * The router's pick wins when it fits; otherwise the cheapest option
 * is tried; when even that costs more than the cap the answer is a
 * plain no-fit, never a silent over-budget pick.
 */
export function routeWithCap(task, opts = {}, capUsd = 0.10) {
  const first = route(task, opts);
  if (first.model && first.costEstimate.amount <= capUsd) {
    return { ...first, withinCap: true, noFit: false };
  }
  // Cheapest BY COST, not by score: the score-led 'cheapest'
  // preference still favours quality while text costs are ~$0, so the
  // minimum-cost eligible model is found directly. routeModel() then
  // builds its full route result, reasons re-derived from that pick.
  const health = opts.health || {};
  const allowPaid = opts.allowPaid === true;
  const voiceNeed = task.type === 'voice' ? (task.needs === 'tts' ? 'tts' : 'stt') : null;
  const eligible = MODELS.filter((m) => m.kinds.includes(task.type)
    && (!voiceNeed || m.voiceKind === voiceNeed)
    && (m.quality?.[task.type] ?? 0) > 0
    && health[m.provider] !== 'down'
    && (allowPaid || !m.paid));
  let cheapest = null;
  let cheapestCost = Infinity;
  for (const m of eligible) {
    const c = estimateCost(m, task).amount;
    if (c < cheapestCost) { cheapest = m; cheapestCost = c; }
  }
  if (cheapest && cheapestCost <= capUsd) {
    const r = routeModel(cheapest.id, task, opts) || route(task, { ...opts, prefer: 'cheapest' });
    return { ...r, withinCap: true, noFit: false, capNote: `Best pick was over the $${capUsd} cap — the cheapest option (${cheapest.label}) fits at $${cheapestCost.toFixed(5)}.` };
  }
  return {
    model: null, provider: null, fallbackChain: [], withinCap: false, noFit: true,
    cheapestCost: cheapest ? cheapestCost : null,
    message: cheapest
      ? `Nothing fits a $${capUsd} cap — the cheapest option (${cheapest.label}) costs $${cheapestCost} per call. Raise the cap or pick a cheaper kind of work.`
      : `Nothing fits a $${capUsd} cap — no model in the catalogue can do this kind of work.`,
    reasons: first.reasons,
    costEstimate: { amount: 0, currency: 'USD', unit: 'per call', note: '$0.00' },
    latencyEstimate: { ms: 0, note: '—' },
    receipt: `No route within the $${capUsd} cap.`,
  };
}

/* ---- shared assertion helpers ------------------------------------ */

/* Every one of the four reasons must name the pick — by its label or
   its provider id — so an override (or a reroute) can never leave a
   stale reason behind. */
export function reasonsNamePick(r, modelId) {
  const m = getModel(modelId);
  if (!m) return false;
  const vals = Object.values(r.reasons || {});
  if (vals.length !== 4) return false;
  return vals.every((v) => {
    const s = String(v).toLowerCase();
    return s.includes(m.label.toLowerCase()) || s.includes(m.provider.toLowerCase());
  });
}

function chainText(chain) {
  return (chain || []).join(' → ') || '(no chain)';
}

/* The checks every route scenario runs: the pick is the expected one
   (when pinned), it is free unless opt-in, all four reasons name it,
   the fallback chain leads with it, and the cost stays within the cap. */
function checkRoute(r, { model, cap, free = true } = {}) {
  const problems = [];
  if (!r.model) {
    problems.push('no model routed');
    return problems;
  }
  if (model && r.model !== model) problems.push(`expected pick ${model}, got ${r.model}`);
  const m = getModel(r.model);
  if (free && m?.paid) problems.push(`picked paid model ${r.model} without opt-in`);
  if (!reasonsNamePick(r, r.model)) problems.push('a reason does not name the pick');
  if (!Array.isArray(r.fallbackChain) || r.fallbackChain[0] !== r.model) {
    problems.push('fallback chain does not lead with the pick');
  }
  if (cap != null && r.costEstimate.amount > cap) {
    problems.push(`cost $${r.costEstimate.amount.toFixed(5)} over cap $${cap}`);
  }
  return problems;
}

function res(s, pass, expected, actual, extra = {}) {
  return {
    id: s.id, group: s.group, name: s.name, pass,
    expected, actual,
    model: extra.model ?? null,
    chain: extra.chain ?? [],
    costUsd: extra.costUsd ?? null,
    detail: extra.detail || '',
  };
}

function routeOutcome(s, r, { model, cap, free = true, expectedText }) {
  const problems = checkRoute(r, { model, cap, free });
  const pick = r.model ? `${r.model} (${chainText(r.fallbackChain)})` : 'no model';
  return res(s, problems.length === 0,
    expectedText || `pick ${model || 'a free model'} · reasons name the pick · chain leads with the pick${cap != null ? ` · cost ≤ $${cap}` : ''}`,
    problems.length ? problems.join('; ') : `${pick} · $${(r.costEstimate?.amount ?? 0).toFixed(5)}`,
    { model: r.model, chain: r.fallbackChain || [], costUsd: r.costEstimate?.amount ?? null });
}

const T = (type, prompt, extra = {}) => ({ type, prompt, ...extra });

/* ------------------------------------------------------------------ */
/* Scenarios                                                           */
/* ------------------------------------------------------------------ */

export const SCENARIOS = [
  // ---- task variety: every task type routes to a free model that can do it ----
  {
    id: 'T01', group: 'task', name: 'Chat routes to a free model',
    blurb: 'A plain chat prompt picks the best free chat model.',
    run: async () => {
      const r = route(T('chat', 'Hi there, how are you?'), {});
      return routeOutcome(SCENARIOS_BY_ID.T01, r, { model: 'gemini-2.5-flash-lite' });
    },
  },
  {
    id: 'T02', group: 'task', name: 'Code routes to the strongest free coder',
    blurb: 'Code picks Groq gpt-oss-120b — quality 5/5 for code, free.',
    run: async () => {
      const r = route(T('code', 'Write a function that reverses a string.'), {});
      return routeOutcome(SCENARIOS_BY_ID.T02, r, { model: 'gpt-oss-120b' });
    },
  },
  {
    id: 'T03', group: 'task', name: 'Translate to Spanish routes to Groq',
    blurb: 'Translate is the JusTalk-proven path: Groq gpt-oss-120b.',
    run: async () => {
      const r = route(T('translate', 'Good morning, how are you?', { targetLanguage: 'Spanish' }), {});
      return routeOutcome(SCENARIOS_BY_ID.T03, r, { model: 'gpt-oss-120b' });
    },
  },
  {
    id: 'T04', group: 'task', name: 'Translate to French routes to Groq',
    blurb: 'The target language changes the reason text, not the pick.',
    run: async () => {
      const r = route(T('translate', 'Good morning, how are you?', { targetLanguage: 'French' }), {});
      return routeOutcome(SCENARIOS_BY_ID.T04, r, { model: 'gpt-oss-120b' });
    },
  },
  {
    id: 'T05', group: 'task', name: 'Translate to German routes to Groq',
    blurb: 'Same pick for German — routing is per task type, not per language.',
    run: async () => {
      const r = route(T('translate', 'Good morning, how are you?', { targetLanguage: 'German' }), {});
      return routeOutcome(SCENARIOS_BY_ID.T05, r, { model: 'gpt-oss-120b' });
    },
  },
  {
    id: 'T06', group: 'task', name: 'Summarise routes to a free model',
    blurb: 'Summarise picks Gemini Flash-Lite — quality 4/5, cheapest fast text.',
    run: async () => {
      const r = route(T('summarise', 'Summarise this long report in three bullets.'), {});
      return routeOutcome(SCENARIOS_BY_ID.T06, r, { model: 'gemini-2.5-flash-lite' });
    },
  },
  {
    id: 'T07', group: 'task', name: 'Reason routes to the strongest free reasoner',
    blurb: 'Reason picks Groq gpt-oss-120b — quality 5/5 for reasoning.',
    run: async () => {
      const r = route(T('reason', 'Why is the sky blue? Explain it simply.'), {});
      return routeOutcome(SCENARIOS_BY_ID.T07, r, { model: 'gpt-oss-120b' });
    },
  },
  {
    id: 'T08', group: 'task', name: 'Image routes to the quality pick by default',
    blurb: 'Prefer Best: Nano Banana (quality 5/5) leads for images.',
    run: async () => {
      const r = route(T('image', 'A cozy coffee shop in warm morning light.'), {});
      return routeOutcome(SCENARIOS_BY_ID.T08, r, { model: 'gemini-2.5-flash-image' });
    },
  },
  {
    id: 'T09', group: 'task', name: 'Voice speech-to-text routes to Whisper',
    blurb: 'STT is Groq Whisper large-v3-turbo — the only STT model in the catalogue.',
    run: async () => {
      const r = route(T('voice', '', { needs: 'stt' }), {});
      return routeOutcome(SCENARIOS_BY_ID.T09, r, { model: 'whisper-large-v3-turbo' });
    },
  },
  {
    id: 'T10', group: 'task', name: 'Voice text-to-speech routes to Google TTS',
    blurb: 'TTS picks the cheap path: Google TTS Standard, $0 inside 4M free chars/month.',
    run: async () => {
      const r = route(T('voice', 'Hello, welcome to the shop.', { needs: 'tts' }), {});
      return routeOutcome(SCENARIOS_BY_ID.T10, r, { model: 'google-tts-standard' });
    },
  },

  // ---- preference variety: same task, different preference ----
  {
    id: 'P01', group: 'preference', name: 'Image: Best vs Cheapest pick different models',
    blurb: 'Best takes Nano Banana ($0.039, quality 5); Cheapest takes FLUX ($0.003, quality 4).',
    run: async () => {
      const best = route(T('image', 'A cozy coffee shop.'), { prefer: 'best' });
      const cheap = route(T('image', 'A cozy coffee shop.'), { prefer: 'cheapest' });
      const pass = best.model === 'gemini-2.5-flash-image' && cheap.model === 'flux-schnell' && best.model !== cheap.model;
      return res(SCENARIOS_BY_ID.P01, pass,
        'best = gemini-2.5-flash-image, cheapest = flux-schnell (different picks)',
        `best = ${best.model}, cheapest = ${cheap.model}`,
        { model: best.model, chain: best.fallbackChain, costUsd: best.costEstimate.amount,
          detail: `Cheapest: ${cheap.model} at $${cheap.costEstimate.amount.toFixed(3)} vs Best at $${best.costEstimate.amount.toFixed(3)}.` });
    },
  },
  {
    id: 'P02', group: 'preference', name: 'Image: Fastest agrees with Cheapest',
    blurb: 'FLUX is both cheapest and fastest for images (2.5s vs 4s) — preferences agree here.',
    run: async () => {
      const fast = route(T('image', 'A cozy coffee shop.'), { prefer: 'fastest' });
      const cheap = route(T('image', 'A cozy coffee shop.'), { prefer: 'cheapest' });
      const pass = fast.model === 'flux-schnell' && fast.model === cheap.model;
      return res(SCENARIOS_BY_ID.P02, pass,
        'fastest = flux-schnell, same as cheapest',
        `fastest = ${fast.model}, cheapest = ${cheap.model}`,
        { model: fast.model, chain: fast.fallbackChain, costUsd: fast.costEstimate.amount });
    },
  },
  {
    id: 'P03', group: 'preference', name: 'Translate: all three preferences agree on Groq',
    blurb: 'Text costs are ~$0.00000, so cost and speed barely move the score — quality decides, and Groq wins on all three.',
    run: async () => {
      const task = T('translate', 'Good morning, how are you?', { targetLanguage: 'Spanish' });
      const best = route(task, { prefer: 'best' });
      const cheap = route(task, { prefer: 'cheapest' });
      const fast = route(task, { prefer: 'fastest' });
      const pass = best.model === 'gpt-oss-120b' && cheap.model === 'gpt-oss-120b' && fast.model === 'gpt-oss-120b';
      return res(SCENARIOS_BY_ID.P03, pass,
        'best = cheapest = fastest = gpt-oss-120b',
        `best = ${best.model}, cheapest = ${cheap.model}, fastest = ${fast.model}`,
        { model: best.model, chain: best.fallbackChain, costUsd: best.costEstimate.amount,
          detail: 'Agreement is the correct outcome here: at ~$0.00000 a call, quality is the only dimension with room to differ.' });
    },
  },
  {
    id: 'P04', group: 'preference', name: 'Chat: all three preferences agree on Flash-Lite',
    blurb: 'Flash-Lite is fastest, joint-cheapest and quality 4/5 for chat — one pick serves all three.',
    run: async () => {
      const task = T('chat', 'Hi there, how are you?');
      const best = route(task, { prefer: 'best' });
      const cheap = route(task, { prefer: 'cheapest' });
      const fast = route(task, { prefer: 'fastest' });
      const pass = best.model === 'gemini-2.5-flash-lite' && cheap.model === 'gemini-2.5-flash-lite' && fast.model === 'gemini-2.5-flash-lite';
      return res(SCENARIOS_BY_ID.P04, pass,
        'best = cheapest = fastest = gemini-2.5-flash-lite',
        `best = ${best.model}, cheapest = ${cheap.model}, fastest = ${fast.model}`,
        { model: best.model, chain: best.fallbackChain, costUsd: best.costEstimate.amount });
    },
  },
  {
    id: 'P05', group: 'preference', name: 'Quality: the pick scores 5/5 for the task',
    blurb: '"Quality" is the Best preference, quality-led: translate must land on a quality-5 model.',
    run: async () => {
      const r = route(T('translate', 'Good morning, how are you?', { targetLanguage: 'Spanish' }), { prefer: 'best' });
      const q = getModel(r.model)?.quality?.translate ?? 0;
      const problems = checkRoute(r, { model: 'gpt-oss-120b' });
      if (q !== 5) problems.push(`quality is ${q}/5, not 5/5`);
      return res(SCENARIOS_BY_ID.P05, problems.length === 0,
        'pick gpt-oss-120b with quality 5/5 for translate',
        problems.length ? problems.join('; ') : `gpt-oss-120b, quality ${q}/5`,
        { model: r.model, chain: r.fallbackChain, costUsd: r.costEstimate.amount });
    },
  },

  // ---- provider down: reroute, never a paid model by surprise ----
  {
    id: 'D01', group: 'down', name: 'Gemini down: translate reroutes, reasons say so',
    blurb: 'Groq is up, so translate stays on Groq — but the reason must name the skipped Gemini models.',
    run: async () => {
      const r = route(T('translate', 'Hello', { targetLanguage: 'Spanish' }), { health: { gemini: 'down' } });
      const problems = checkRoute(r, { model: 'gpt-oss-120b' });
      if (!r.reasons.uptime.includes('Skipped down') || !r.reasons.uptime.includes('Gemini')) {
        problems.push(`uptime reason does not name the skipped Gemini models: "${r.reasons.uptime}"`);
      }
      if (r.fallbackChain.includes('gemini-2.5-flash-lite')) problems.push('fallback chain still lists a down Gemini model');
      return res(SCENARIOS_BY_ID.D01, problems.length === 0,
        'pick gpt-oss-120b · uptime reason names the skipped Gemini models · chain has no down model',
        problems.length ? problems.join('; ') : `gpt-oss-120b · "${r.reasons.uptime}"`,
        { model: r.model, chain: r.fallbackChain, costUsd: r.costEstimate.amount });
    },
  },
  {
    id: 'D02', group: 'down', name: 'Groq down: translate reroutes to ERNIE',
    blurb: 'The default is down, so the next healthy model takes the pick — ERNIE 5.5 Flash (free, $0, verified live Dec 5).',
    run: async () => {
      const r = route(T('translate', 'Hello', { targetLanguage: 'Spanish' }), { health: { groq: 'down' } });
      const problems = checkRoute(r, { model: 'baidu/ernie-5.5-flash-preview:free' });
      if (!r.reasons.uptime.includes('Skipped down') || !r.reasons.uptime.includes('Groq')) {
        problems.push(`uptime reason does not name the skipped Groq models: "${r.reasons.uptime}"`);
      }
      if (r.fallbackChain.includes('gpt-oss-120b')) problems.push('fallback chain still lists the down Groq model');
      return res(SCENARIOS_BY_ID.D02, problems.length === 0,
        'pick baidu/ernie-5.5-flash-preview:free · uptime reason names the skipped Groq models · chain has no down model',
        problems.length ? problems.join('; ') : `baidu/ernie-5.5-flash-preview:free · "${r.reasons.uptime}"`,
        { model: r.model, chain: r.fallbackChain, costUsd: r.costEstimate.amount });
    },
  },
  {
    id: 'D03', group: 'down', name: 'Gemini + Groq down: translate still finds a free model',
    blurb: 'Both big free providers down — ERNIE 5.5 Flash (OpenRouter free, $0) takes it. Never a paid model.',
    run: async () => {
      const r = route(T('translate', 'Hello', { targetLanguage: 'Spanish' }), { health: { gemini: 'down', groq: 'down' } });
      const problems = checkRoute(r, { model: 'baidu/ernie-5.5-flash-preview:free' });
      return res(SCENARIOS_BY_ID.D03, problems.length === 0,
        'pick baidu/ernie-5.5-flash-preview:free (free, $0) · never paid',
        problems.length ? problems.join('; ') : `baidu/ernie-5.5-flash-preview:free · $${r.costEstimate.amount.toFixed(5)}`,
        { model: r.model, chain: r.fallbackChain, costUsd: r.costEstimate.amount });
    },
  },
  {
    id: 'D04', group: 'down', name: 'All free providers down: plain failure, never paid',
    blurb: 'Nothing free is up — the router says so plainly and routes to nothing, instead of silently spending on a paid model.',
    run: async () => {
      const health = { gemini: 'down', groq: 'down', openrouter: 'down', mistral: 'down' };
      const r = route(T('translate', 'Hello', { targetLanguage: 'Spanish' }), { health });
      const pass = r.model === null && r.fallbackChain.length === 0 && /No route available/.test(r.receipt);
      return res(SCENARIOS_BY_ID.D04, pass,
        'model null · empty chain · receipt says "No route available"',
        `model = ${r.model} · chain = [${r.fallbackChain.join(', ')}] · receipt = "${r.receipt}"`,
        { model: r.model, chain: r.fallbackChain, costUsd: 0,
          detail: 'Paid models stay opt-in even when everything free is down — spending needs an explicit allowPaid.' });
    },
  },

  // ---- fallback engages: first pick fails, the chain takes over ----
  {
    id: 'F01', group: 'fallback', name: 'Single call: first pick fails, fallback runs',
    blurb: 'Simulated 429 on Groq — ERNIE takes over, the log notes the handover, no dropped turn.',
    run: async () => {
      const attempts = [];
      const log = await runTask(T('translate', 'Hello', { targetLanguage: 'Spanish' }), {
        simulate: true, simulateFailures: { 'step-1': 1 },
        onAttempt: (a) => attempts.push(a.model.id),
      });
      const step = log.steps[0];
      const problems = [];
      if (step.model !== 'baidu/ernie-5.5-flash-preview:free') problems.push(`fallback model is ${step.model}, expected baidu/ernie-5.5-flash-preview:free`);
      if (!step.fallback.tried.includes('gpt-oss-120b')) problems.push('log does not record the failed Groq attempt');
      if (!/took over after 1 failure/.test(step.fallback.note || '')) problems.push(`fallback note missing the handover: "${step.fallback.note || ''}"`);
      if (attempts.length !== 1 || attempts[0] !== 'gpt-oss-120b') problems.push(`onAttempt fired ${attempts.length} time(s), expected 1 for gpt-oss-120b`);
      if (log.status !== 'completed') problems.push(`run status is ${log.status}, expected completed`);
      return res(SCENARIOS_BY_ID.F01, problems.length === 0,
        'fallback model baidu/ernie-5.5-flash-preview:free · tried [gpt-oss-120b] · note says "took over after 1 failure"',
        problems.length ? problems.join('; ') : `fallback to ${step.model} · "${step.fallback.note}"`,
        { model: step.model, chain: ['gpt-oss-120b', step.model], costUsd: step.costUsd,
          detail: `Run id ${log.id}; onAttempt fired for gpt-oss-120b.` });
    },
  },
  {
    id: 'F02', group: 'fallback', name: 'Workflow: translate step fails, rest of the chain unaffected',
    blurb: 'Groq fails on the translate step only — ERNIE takes that step, extract/review/final run normally.',
    run: async () => {
      const log = await runWorkflow(getTemplate('translate-doc'), {
        input: 'Good morning, how are you?', simulate: true, simulateFailures: { translate: 1 },
      });
      const tr = log.steps.find((s) => s.id === 'translate');
      const others = log.steps.filter((s) => s.id !== 'translate' && s.status === 'completed');
      const problems = [];
      if (tr?.model !== 'baidu/ernie-5.5-flash-preview:free') problems.push(`translate step ran on ${tr?.model}, expected baidu/ernie-5.5-flash-preview:free`);
      if (!/took over after 1 failure/.test(tr?.fallback?.note || '')) problems.push('translate step has no handover note');
      if (others.length !== 3) problems.push(`only ${others.length} of the other 3 steps completed`);
      if (log.status !== 'completed') problems.push(`run status is ${log.status}, expected completed`);
      return res(SCENARIOS_BY_ID.F02, problems.length === 0,
        'translate step falls back to baidu/ernie-5.5-flash-preview:free with a handover note · other 3 steps complete',
        problems.length ? problems.join('; ') : `translate → ${tr.model} · others: ${others.map((s) => s.id).join(', ')}`,
        { model: tr?.model, chain: ['gpt-oss-120b', tr?.model], costUsd: log.totals.costUsd,
          detail: `Run id ${log.id}; totals $${log.totals.costUsd.toFixed(5)} / ${log.totals.latencyMs}ms.` });
    },
  },

  // ---- budget caps ----
  {
    id: 'C01', group: 'cap', name: 'Cap $0.10: a normal translate fits',
    blurb: 'A $0.10 cap is generous for text — the normal Groq pick costs ~$0.00000.',
    run: async () => {
      const r = routeWithCap(T('translate', 'Good morning, how are you?', { targetLanguage: 'Spanish' }), {}, 0.10);
      const problems = [];
      if (!r.model) problems.push('no model routed');
      if (r.model !== 'gpt-oss-120b') problems.push(`pick is ${r.model}, expected gpt-oss-120b`);
      if (!r.withinCap) problems.push('route reported over the cap');
      if (r.costEstimate.amount > 0.10) problems.push(`cost $${r.costEstimate.amount} over $0.10`);
      return res(SCENARIOS_BY_ID.C01, problems.length === 0,
        'pick gpt-oss-120b within the $0.10 cap',
        problems.length ? problems.join('; ') : `gpt-oss-120b · $${r.costEstimate.amount.toFixed(5)} ≤ $0.10`,
        { model: r.model, chain: r.fallbackChain, costUsd: r.costEstimate.amount });
    },
  },
  {
    id: 'C02', group: 'cap', name: 'Tiny cap $0.000001: translate falls back to a $0 model',
    blurb: 'A 66-char prompt costs Groq ~$0.000008 — over the tiny cap — so the cheapest free option ($0) takes it.',
    run: async () => {
      const r = routeWithCap(T('translate', 'Good morning, how are you? We meet at nine to review the plan.', { targetLanguage: 'Spanish' }), {}, 0.000001);
      const problems = [];
      if (!r.model) problems.push('no model routed — a $0 option exists');
      if (r.costEstimate.amount > 0.000001) problems.push(`cost $${r.costEstimate.amount} over the $0.000001 cap`);
      if (r.model && !['llama-3.3-70b-instruct:free', 'mistral-small-latest'].includes(r.model)) {
        problems.push(`pick is ${r.model}, expected one of the $0 models (Llama 3.3 free, Mistral Small)`);
      }
      if (r.model && getModel(r.model)?.paid) problems.push('picked a paid model under a tiny cap');
      return res(SCENARIOS_BY_ID.C02, problems.length === 0,
        'pick a $0 free model (Llama 3.3 free or Mistral Small) within the $0.000001 cap',
        problems.length ? problems.join('; ') : `${r.model} · $${r.costEstimate.amount.toFixed(5)} ≤ $0.000001`,
        { model: r.model, chain: r.fallbackChain, costUsd: r.costEstimate.amount,
          detail: r.capNote || '' });
    },
  },
  {
    id: 'C03', group: 'cap', name: 'Tiny cap $0.000001: an image has no fit — said plainly',
    blurb: 'The cheapest image is FLUX at $0.003 — over the cap — so the answer is a plain no-fit, never a silent overspend.',
    run: async () => {
      const r = routeWithCap(T('image', 'A cozy coffee shop.'), {}, 0.000001);
      const pass = r.model === null && r.noFit === true && /Nothing fits/.test(r.message || '') && /0\.003/.test(r.message || '');
      return res(SCENARIOS_BY_ID.C03, pass,
        'model null · plain "Nothing fits" message naming the cheapest cost $0.003',
        `model = ${r.model} · message = "${r.message || ''}"`,
        { model: r.model, chain: [], costUsd: null,
          detail: `Cheapest image option costs $${r.cheapestCost} — above the cap.` });
    },
  },

  // ---- paid: opt-in only, wins on merit only ----
  {
    id: 'M01', group: 'paid', name: 'Default (allowPaid off): never a paid model',
    blurb: 'Every task type, default options — the pick is always free.',
    run: async () => {
      const tasks = [
        T('chat', 'Hi'), T('code', 'reverse a string'), T('translate', 'Hello', { targetLanguage: 'Spanish' }),
        T('summarise', 'long text'), T('reason', 'why?'), T('image', 'a cat'),
        T('voice', 'Hello', { needs: 'tts' }), T('voice', '', { needs: 'stt' }),
      ];
      const picks = tasks.map((t) => route(t, {}));
      const paid = picks.filter((r) => r.model && getModel(r.model)?.paid);
      const problems = [];
      if (paid.length) problems.push(`paid picks: ${paid.map((r) => r.model).join(', ')}`);
      if (picks.some((r) => !r.model)) problems.push('a task type routed to nothing');
      return res(SCENARIOS_BY_ID.M01, problems.length === 0,
        'all 8 task variants pick a free model',
        problems.length ? problems.join('; ') : picks.map((r) => r.model).join(', '),
        { model: picks[0]?.model, chain: picks[0]?.fallbackChain || [], costUsd: null,
          detail: 'Paid models (GPT-5, Claude, Gemini Pro, GPT Image 1, ElevenLabs) stay out unless allowPaid is on.' });
    },
  },
  {
    id: 'M02', group: 'paid', name: 'Opted in: paid wins only where it earns it',
    blurb: 'Summarise with allowPaid: GPT-5 wins on quality 5/5 and says PAID plainly. Translate still takes free Groq — paid only wins on merit.',
    run: async () => {
      const sum = route(T('summarise', 'Summarise this long report.'), { allowPaid: true, prefer: 'best' });
      const tr = route(T('translate', 'Hello', { targetLanguage: 'Spanish' }), { allowPaid: true, prefer: 'best' });
      const problems = [];
      if (sum.model !== 'gpt-5') problems.push(`summarise with allowPaid picked ${sum.model}, expected gpt-5`);
      if (!/PAID/.test(sum.reasons.cost || '')) problems.push('summarise cost reason does not say PAID');
      if (tr.model !== 'gpt-oss-120b') problems.push(`translate with allowPaid picked ${tr.model}, expected free gpt-oss-120b`);
      return res(SCENARIOS_BY_ID.M02, problems.length === 0,
        'summarise = gpt-5 (PAID, said plainly) · translate = gpt-oss-120b (free still wins)',
        problems.length ? problems.join('; ') : `summarise = ${sum.model} · translate = ${tr.model}`,
        { model: sum.model, chain: sum.fallbackChain, costUsd: sum.costEstimate.amount,
          detail: `Summarise cost reason: "${sum.reasons.cost}"` });
    },
  },

  // ---- override: forced pick re-derives everything; bad ones refuse ----
  {
    id: 'O01', group: 'override', name: 'Override to Gemini re-derives all four reasons',
    blurb: 'Force Flash-Lite for translate — every reason must name Gemini, never the router’s Groq pick.',
    run: async () => {
      const r = routeModel('gemini-2.5-flash-lite', T('translate', 'Hello', { targetLanguage: 'Spanish' }), {});
      const problems = [];
      if (!r) problems.push('routeModel returned null for a valid override');
      else {
        if (r.model !== 'gemini-2.5-flash-lite') problems.push(`model is ${r.model}`);
        if (r.fallbackChain[0] !== 'gemini-2.5-flash-lite') problems.push('chain does not lead with the override');
        if (!reasonsNamePick(r, 'gemini-2.5-flash-lite')) problems.push('a reason does not name Gemini');
        if (!r.overridden) problems.push('result is not flagged overridden');
        if (/cheapest that still meets the quality bar/.test(r.reasons.cost)) {
          problems.push('cost reason falsely claims the override is the cheapest');
        }
      }
      return res(SCENARIOS_BY_ID.O01, problems.length === 0,
        'model gemini-2.5-flash-lite · chain leads with it · all four reasons name Gemini · flagged overridden',
        problems.length ? problems.join('; ') : `gemini-2.5-flash-lite · chain ${chainText(r.fallbackChain)}`,
        { model: r?.model, chain: r?.fallbackChain || [], costUsd: r?.costEstimate.amount ?? null });
    },
  },
  {
    id: 'O02', group: 'override', name: 'Invalid override id returns null',
    blurb: 'An unknown model id is refused plainly — null, not a crash, not a silent reroute.',
    run: async () => {
      const r = routeModel('no-such-model', T('translate', 'Hello', { targetLanguage: 'Spanish' }), {});
      return res(SCENARIOS_BY_ID.O02, r === null,
        'routeModel returns null',
        `routeModel returned ${r === null ? 'null' : JSON.stringify(r.model)}`,
        { model: null, chain: [], costUsd: null });
    },
  },
  {
    id: 'O03', group: 'override', name: 'Wrong-kind and unpaid overrides both refuse',
    blurb: 'FLUX cannot translate, and GPT-5 cannot be forced without opt-in — both return null.',
    run: async () => {
      const wrongKind = routeModel('flux-schnell', T('translate', 'Hello', { targetLanguage: 'Spanish' }), {});
      const unpaid = routeModel('gpt-5', T('chat', 'Hi'), {});
      const paidOk = routeModel('gpt-5', T('chat', 'Hi'), { allowPaid: true });
      const pass = wrongKind === null && unpaid === null && paidOk?.model === 'gpt-5';
      return res(SCENARIOS_BY_ID.O03, pass,
        'flux-for-translate = null · gpt-5 without opt-in = null · gpt-5 with allowPaid = gpt-5',
        `wrong-kind = ${wrongKind} · unpaid = ${unpaid} · paid-with-opt-in = ${paidOk?.model}`,
        { model: paidOk?.model, chain: paidOk?.fallbackChain || [], costUsd: paidOk?.costEstimate.amount ?? null });
    },
  },

  // ---- edge cases ----
  {
    id: 'E01', group: 'edge', name: 'Empty prompt is a plain validation, not a crash',
    blurb: 'Blank prompt → "The prompt is empty" — nothing is routed, nothing throws.',
    run: async () => {
      const v = validateTask({ type: 'translate', prompt: '   ', targetLanguage: 'Spanish' });
      const pass = v.ok === false && /empty/i.test(v.error || '');
      return res(SCENARIOS_BY_ID.E01, pass,
        'validation fails with a plain "prompt is empty" message',
        `ok = ${v.ok} · error = "${v.error || ''}"`,
        { model: null, chain: [], costUsd: null });
    },
  },
  {
    id: 'E02', group: 'edge', name: 'Very long prompt: estimates scale, cost stays sane',
    blurb: '200,000 chars ≈ 50,000 tokens — translate routes to the $0 ERNIE model, cost $0.00, under $0.10.',
    run: async () => {
      const prompt = 'x'.repeat(200000);
      const tokens = estimateTokens(prompt);
      const r = route(T('translate', prompt, { targetLanguage: 'Spanish' }), {});
      const problems = checkRoute(r, { model: 'baidu/ernie-5.5-flash-preview:free', cap: 0.10 });
      if (tokens < 10000) problems.push(`token estimate ${tokens} did not scale with a 200k-char prompt`);
      return res(SCENARIOS_BY_ID.E02, problems.length === 0,
        'pick baidu/ernie-5.5-flash-preview:free · ~50,000 tokens · cost $0.00 ≤ $0.10',
        problems.length ? problems.join('; ') : `baidu/ernie-5.5-flash-preview:free · ~${tokens.toLocaleString()} tokens · $${r.costEstimate.amount.toFixed(5)}`,
        { model: r.model, chain: r.fallbackChain, costUsd: r.costEstimate.amount,
          detail: r.costEstimate.note });
    },
  },
  {
    id: 'E03', group: 'edge', name: 'Unknown task type is a plain validation',
    blurb: '"teleport" is not a task type — the error names the seven valid ones.',
    run: async () => {
      const v = validateTask({ type: 'teleport', prompt: 'Beam me up.' });
      const pass = v.ok === false && /Unknown task type/.test(v.error || '') && TASK_TYPES.every((t) => (v.error || '').includes(t));
      return res(SCENARIOS_BY_ID.E03, pass,
        'validation fails naming all seven valid task types',
        `ok = ${v.ok} · error = "${v.error || ''}"`,
        { model: null, chain: [], costUsd: null });
    },
  },

  // ---- limits: free-tier allowances + specialist roles (Dec 5) ----
  {
    id: 'L01', group: 'limits', name: 'Architecture / deep reasoning routes to Gemini 3.8 Flash',
    blurb: 'An architecture task asks for the top-tier frontier model — Gemini 3.8 Flash earns the role bonus and wins on quality.',
    run: async () => {
      const r = route(T('reason', 'Design the system architecture for a multi-tenant billing service.', { architecture: true }), {});
      const problems = checkRoute(r, { model: 'gemini-3.8-flash' });
      if (!/top-tier frontier/i.test(r.reasons.quality || '')) problems.push(`quality reason does not say why the frontier pick won: "${r.reasons.quality}"`);
      if (!/outranks price/.test(r.reasons.cost || '')) problems.push(`cost reason does not admit the frontier pick costs more than the cheapest free model: "${r.reasons.cost}"`);
      return res(SCENARIOS_BY_ID.L01, problems.length === 0,
        'pick gemini-3.8-flash · quality reason names the frontier role · cost reason admits it costs more',
        problems.length ? problems.join('; ') : `gemini-3.8-flash · "${r.reasons.quality}"`,
        { model: r.model, chain: r.fallbackChain, costUsd: r.costEstimate.amount,
          detail: `Cost reason: "${r.reasons.cost}"` });
    },
  },
  {
    id: 'L02', group: 'limits', name: 'Gemini cap exhausted: skipped with the cap named, Nemotron takes over',
    blurb: 'All 20 of Gemini 3.8 Flash’s free requests today are used — the router skips it, names the 20/day cap in the reasons, and the Nemotron workhorse takes the bulk architecture job.',
    run: async () => {
      const task = T('reason', 'Design the system architecture for a multi-tenant billing service.', { architecture: true, bulk: true });
      const r = route(task, { usage: { 'gemini-3.8-flash': 20 } });
      const problems = checkRoute(r, { model: 'nvidia/nemotron-3-ultra-550b-a55b' });
      if (!/Gemini 3\.8 Flash/.test(r.reasons.cost || '') || !/20 requests\/day/.test(r.reasons.cost || '')) {
        problems.push(`cost reason does not name the exhausted cap: "${r.reasons.cost}"`);
      }
      if (!/already used/.test(r.reasons.cost || '')) problems.push('cost reason does not say the allowance is already used');
      if (!/midnight Pacific/.test(r.reasons.cost || '')) problems.push('cost reason does not name the reset (midnight Pacific)');
      if (r.fallbackChain.includes('gemini-3.8-flash')) problems.push('fallback chain still lists the exhausted Gemini model');
      if (!r.skippedCaps?.some((c) => c.model === 'gemini-3.8-flash' && c.cap === 20 && c.used === 20)) {
        problems.push('result does not report the skipped cap (skippedCaps)');
      }
      return res(SCENARIOS_BY_ID.L02, problems.length === 0,
        'pick nvidia/nemotron-3-ultra-550b-a55b · cost reason names Gemini 3.8 Flash + the 20/day cap + midnight Pacific reset · chain has no exhausted model',
        problems.length ? problems.join('; ') : `nemotron · "${r.reasons.cost}"`,
        { model: r.model, chain: r.fallbackChain, costUsd: r.costEstimate.amount,
          detail: `skippedCaps: ${JSON.stringify(r.skippedCaps)}` });
    },
  },
  {
    id: 'L03', group: 'limits', name: 'Bulk code / reasoning routes to the Nemotron workhorse',
    blurb: 'A bulk job needs many calls — Nemotron’s 10,000/day free trial earns the role bonus and wins over Groq.',
    run: async () => {
      const code = route(T('code', 'Refactor this module into smaller functions.', { bulk: true }), {});
      const reason = route(T('reason', 'Weigh the trade-offs of three designs.', { bulk: true }), {});
      const problems = [];
      for (const [name, r] of [['code', code], ['reason', reason]]) {
        problems.push(...checkRoute(r, { model: 'nvidia/nemotron-3-ultra-550b-a55b' }).map((p) => `${name}: ${p}`));
        if (!/workhorse/i.test(r.reasons.quality || '')) problems.push(`${name}: quality reason does not say why the workhorse won`);
      }
      return res(SCENARIOS_BY_ID.L03, problems.length === 0,
        'bulk code = nemotron · bulk reason = nemotron · quality reasons name the workhorse role',
        problems.length ? problems.join('; ') : `code = ${code.model} · reason = ${reason.model}`,
        { model: code.model, chain: code.fallbackChain, costUsd: code.costEstimate.amount,
          detail: `Nemotron free limit: ${getModel('nvidia/nemotron-3-ultra-550b-a55b').freeLimits.rpd.toLocaleString()} requests/day, $0.` });
    },
  },
  {
    id: 'L04', group: 'limits', name: 'Tinsel is never the pick for Reason or architecture',
    blurb: 'Tinsel is a small-edit model only — a plain reason task and an architecture task both route elsewhere, and forcing it returns null.',
    run: async () => {
      const plain = route(T('reason', 'Why is the sky blue? Explain it simply.'), {});
      const arch = route(T('reason', 'Design the system architecture.', { architecture: true }), {});
      const forced = routeModel('stealth/tinsel-alpha', T('reason', 'Plan the migration.'), {});
      const problems = [];
      if (plain.model === 'stealth/tinsel-alpha') problems.push('plain reason routed to Tinsel');
      if (plain.fallbackChain.includes('stealth/tinsel-alpha')) problems.push('plain-reason chain lists Tinsel');
      if (arch.model !== 'gemini-3.8-flash') problems.push(`architecture reason is ${arch.model}, expected gemini-3.8-flash`);
      if (arch.fallbackChain.includes('stealth/tinsel-alpha')) problems.push('architecture chain lists Tinsel');
      if (forced !== null) problems.push('routeModel forced Tinsel onto a reason task instead of refusing');
      return res(SCENARIOS_BY_ID.L04, problems.length === 0,
        'plain reason = gpt-oss-120b · architecture = gemini-3.8-flash · neither chain lists Tinsel · forced Tinsel = null',
        problems.length ? problems.join('; ') : `plain = ${plain.model} · arch = ${arch.model} · forced = ${forced}`,
        { model: arch.model, chain: arch.fallbackChain, costUsd: arch.costEstimate.amount,
          detail: 'Tinsel’s role gate (score −Infinity without smallEdit) keeps it out of every reasoning chain.' });
    },
  },
  {
    id: 'L05', group: 'limits', name: 'Small-edit code step routes to Tinsel',
    blurb: 'A small, repetitive code fix asks for the small fast model — Tinsel earns the role bonus and wins.',
    run: async () => {
      const r = route(T('code', 'Fix the off-by-one error in the loop.', { smallEdit: true }), {});
      const problems = checkRoute(r, { model: 'stealth/tinsel-alpha' });
      if (!/small fast model/i.test(r.reasons.quality || '')) problems.push(`quality reason does not say why the small model won: "${r.reasons.quality}"`);
      const forced = routeModel('stealth/tinsel-alpha', T('code', 'Fix the off-by-one error in the loop.', { smallEdit: true }), {});
      if (forced?.model !== 'stealth/tinsel-alpha') problems.push('routeModel refused a valid small-edit override');
      return res(SCENARIOS_BY_ID.L05, problems.length === 0,
        'pick stealth/tinsel-alpha · quality reason names the small-model role · override accepts it',
        problems.length ? problems.join('; ') : `stealth/tinsel-alpha · "${r.reasons.quality}"`,
        { model: r.model, chain: r.fallbackChain, costUsd: r.costEstimate.amount,
          detail: 'Tinsel: $0 in/out in the stealth preview, 1M context, tool calling + structured outputs.' });
    },
  },
  {
    id: 'L06', group: 'limits', name: 'Tinsel is excluded when the step is planning',
    blurb: 'Planning is a reason task — even with the small-edit flag on, Tinsel (code-only) stays out and a real reasoner takes it.',
    run: async () => {
      const r = route(T('reason', 'Plan the migration to the new billing system.', { smallEdit: true }), {});
      const problems = checkRoute(r, { model: 'gpt-oss-120b' });
      if (r.fallbackChain.includes('stealth/tinsel-alpha')) problems.push('planning chain lists Tinsel');
      if (routeModel('stealth/tinsel-alpha', T('reason', 'Plan the migration.'), {}) !== null) {
        problems.push('routeModel forced Tinsel onto a planning task instead of refusing');
      }
      return res(SCENARIOS_BY_ID.L06, problems.length === 0,
        'pick gpt-oss-120b · chain has no Tinsel · forced Tinsel = null',
        problems.length ? problems.join('; ') : `gpt-oss-120b · chain ${chainText(r.fallbackChain)}`,
        { model: r.model, chain: r.fallbackChain, costUsd: r.costEstimate.amount,
          detail: 'Tinsel’s kinds are code-only and its role gate needs smallEdit on a code task — planning never qualifies.' });
    },
  },

  {
    id: 'L07', group: 'limits', name: 'ERNIE cap exhausted: skipped with the cap named, Flash-Lite takes over',
    blurb: 'All 1,000 of ERNIE’s free OpenRouter requests today are used and Groq is down — the router skips ERNIE, names the 1,000/day cap in the reasons, and Flash-Lite takes the translate job.',
    run: async () => {
      const r = route(T('translate', 'Hello', { targetLanguage: 'Spanish' }), { health: { groq: 'down' }, usage: { 'baidu/ernie-5.5-flash-preview:free': 1000 } });
      const problems = checkRoute(r, { model: 'gemini-2.5-flash-lite' });
      if (!/ERNIE 5\.5 Flash/.test(r.reasons.cost || '') || !/1,000 requests\/day/.test(r.reasons.cost || '')) {
        problems.push(`cost reason does not name the exhausted cap: "${r.reasons.cost}"`);
      }
      if (!/already used/.test(r.reasons.cost || '')) problems.push('cost reason does not say the allowance is already used');
      if (!/midnight UTC/.test(r.reasons.cost || '')) problems.push('cost reason does not name the reset (midnight UTC)');
      if (r.fallbackChain.includes('baidu/ernie-5.5-flash-preview:free')) problems.push('fallback chain still lists the exhausted ERNIE model');
      if (!r.skippedCaps?.some((c) => c.model === 'baidu/ernie-5.5-flash-preview:free' && c.cap === 1000 && c.used === 1000)) {
        problems.push('result does not report the skipped cap (skippedCaps)');
      }
      return res(SCENARIOS_BY_ID.L07, problems.length === 0,
        'pick gemini-2.5-flash-lite · cost reason names ERNIE 5.5 Flash + the 1,000/day cap + midnight UTC reset · chain has no exhausted model',
        problems.length ? problems.join('; ') : `gemini-2.5-flash-lite · "${r.reasons.cost}"`,
        { model: r.model, chain: r.fallbackChain, costUsd: r.costEstimate.amount,
          detail: `skippedCaps: ${JSON.stringify(r.skippedCaps)}` });
    },
  },

  // ---- workflow scenarios ----
  {
    id: 'W01', group: 'workflow', name: 'Translate-a-document with Groq down reroutes per step',
    blurb: 'Groq down: the translate step moves to ERNIE; every step still lands on a healthy free model.',
    run: async () => {
      const p = previewWorkflow(getTemplate('translate-doc'), { health: { groq: 'down' } });
      const byId = Object.fromEntries(p.steps.map((s) => [s.id, s]));
      const problems = [];
      if (byId.translate?.model === 'gpt-oss-120b') problems.push('translate step still on down Groq');
      if (byId.translate?.model !== 'baidu/ernie-5.5-flash-preview:free') problems.push(`translate step is ${byId.translate?.model}, expected baidu/ernie-5.5-flash-preview:free`);
      for (const s of p.steps) {
        if (!s.model) problems.push(`step ${s.id} has no model`);
        else if (getModel(s.model)?.provider === 'groq') problems.push(`step ${s.id} routed to down Groq (${s.model})`);
        else if (getModel(s.model)?.paid) problems.push(`step ${s.id} routed to a paid model`);
      }
      return res(SCENARIOS_BY_ID.W01, problems.length === 0,
        'translate = baidu/ernie-5.5-flash-preview:free · every step on a healthy free model',
        problems.length ? problems.join('; ') : p.steps.map((s) => `${s.id}=${s.model}`).join(' '),
        { model: byId.translate?.model, chain: byId.translate?.fallbackChain || [], costUsd: null,
          detail: `Review reroutes to ${byId.review?.model} too — per-step independence working as designed (each step routes on its own scores, not the chain's).` });
    },
  },
  {
    id: 'W02', group: 'workflow', name: 'Make-an-ad parallel legs: cheap + quality, best kept',
    blurb: 'Preview: FLUX $0.003 (cheap) + Nano Banana $0.039 (quality). Run: both complete, best quality kept.',
    run: async () => {
      const preview = previewWorkflow(getTemplate('make-ad'), {});
      const imgStep = preview.steps.find((s) => s.id === 'image');
      const legs = Object.fromEntries((imgStep?.legs || []).map((l) => [l.id, l]));
      const problems = [];
      if (legs['image-cheap']?.model !== 'flux-schnell') problems.push(`cheap leg is ${legs['image-cheap']?.model}, expected flux-schnell`);
      if (legs['image-best']?.model !== 'gemini-2.5-flash-image') problems.push(`quality leg is ${legs['image-best']?.model}, expected gemini-2.5-flash-image`);
      if (legs['image-cheap']?.costEstimate?.amount !== 0.003) problems.push('cheap leg cost is not $0.003');
      if (legs['image-best']?.costEstimate?.amount !== 0.039) problems.push('quality leg cost is not $0.039');
      const log = await runWorkflow(getTemplate('make-ad'), { input: 'Cozy coffee shop, morning light.', simulate: true });
      const img = log.steps.find((s) => s.id === 'image');
      if (img?.model !== 'gemini-2.5-flash-image') problems.push(`run kept ${img?.model}, expected gemini-2.5-flash-image (best quality)`);
      if ((img?.mergedFrom || []).length !== 2) problems.push(`mergedFrom lists ${(img?.mergedFrom || []).length} legs, expected 2`);
      if (!/Compared 2 models/.test(img?.note || '')) problems.push('run note does not say both models were compared');
      return res(SCENARIOS_BY_ID.W02, problems.length === 0,
        'legs flux-schnell $0.003 + gemini-2.5-flash-image $0.039 · run keeps Nano Banana · both compared',
        problems.length ? problems.join('; ') : `legs ${legs['image-cheap']?.model} + ${legs['image-best']?.model} · kept ${img?.model}`,
        { model: img?.model, chain: [], costUsd: log.totals.costUsd,
          detail: img?.note || '' });
    },
  },
  {
    id: 'W03', group: 'workflow', name: 'Research brief: short input takes the short leg, long takes the long leg',
    blurb: 'A short topic skips the long-summary step; a 200-char topic takes it and skips the short one.',
    run: async () => {
      const shortLog = await runWorkflow(getTemplate('research-brief'), { input: 'Best free AI models', simulate: true });
      const longLog = await runWorkflow(getTemplate('research-brief'), { input: 'x'.repeat(200), simulate: true });
      const status = (log, id) => log.steps.find((s) => s.id === id)?.status;
      const problems = [];
      if (status(shortLog, 'summarise-short') !== 'completed') problems.push(`short input: summarise-short is ${status(shortLog, 'summarise-short')}, expected completed`);
      if (status(shortLog, 'summarise-long') !== 'skipped') problems.push(`short input: summarise-long is ${status(shortLog, 'summarise-long')}, expected skipped`);
      if (status(longLog, 'summarise-long') !== 'completed') problems.push(`long input: summarise-long is ${status(longLog, 'summarise-long')}, expected completed`);
      if (status(longLog, 'summarise-short') !== 'skipped') problems.push(`long input: summarise-short is ${status(longLog, 'summarise-short')}, expected skipped`);
      return res(SCENARIOS_BY_ID.W03, problems.length === 0,
        'short: summarise-short completed, summarise-long skipped · long: the reverse',
        problems.length ? problems.join('; ') : `short: ${status(shortLog, 'summarise-short')}/${status(shortLog, 'summarise-long')} · long: ${status(longLog, 'summarise-long')}/${status(longLog, 'summarise-short')}`,
        { model: null, chain: [], costUsd: shortLog.totals.costUsd + longLog.totals.costUsd,
          detail: `Short run ${shortLog.id}, long run ${longLog.id}.` });
    },
  },
  {
    id: 'W04', group: 'workflow', name: 'Custom chain with an STT step stops plainly',
    blurb: 'A voice STT step inside a workflow cannot record a mic — the run stops there with the plain-words error; the next step never runs.',
    run: async () => {
      const chain = buildCustomChain([{ type: 'voice', needs: 'stt' }, { type: 'chat' }]);
      const sttExecutor = async ({ task }) => {
        if (task.type === 'voice' && task.needs === 'stt') throw new Error(STT_WORKFLOW_ERROR);
        return { kind: 'text', text: 'ok' };
      };
      const log = await runWorkflow(chain, { input: 'hello', simulate: true, executor: sttExecutor });
      const problems = [];
      if (log.status !== 'failed') problems.push(`run status is ${log.status}, expected failed`);
      if (log.steps.length !== 1) problems.push(`${log.steps.length} steps ran, expected exactly 1 (the STT step)`);
      if (!(log.steps[0]?.note || '').includes(STT_WORKFLOW_ERROR)) {
        problems.push(`step note does not carry the plain-words error: "${log.steps[0]?.note || ''}"`);
      }
      return res(SCENARIOS_BY_ID.W04, problems.length === 0,
        'run failed at the STT step · note carries the plain-words error · chat step never ran',
        problems.length ? problems.join('; ') : `status ${log.status} · steps run: ${log.steps.length} · "${log.steps[0]?.note}"`,
        { model: null, chain: [], costUsd: log.totals.costUsd,
          detail: 'Same wording as the app’s workflow executor — record STT from Single route → Run instead.' });
    },
  },
];

// Look-up by id for the run() closures above (defined after the array
// so each scenario can reference itself without a forward declaration).
const SCENARIOS_BY_ID = Object.fromEntries(SCENARIOS.map((s) => [s.id, s]));

/**
 * runScenarios(list) — run the whole battery in order, simulated only.
 * Never writes a job, never touches keys or history, never calls a
 * real model: every workflow run here is simulated (simulate: true is
 * the default) and the STT scenario uses a throwing executor, not a mic.
 * Returns { results, total, passed, failed, startedAt, finishedAt }.
 * A scenario that throws is recorded as a failure, never a crash of
 * the whole battery.
 */
export async function runScenarios(list = SCENARIOS) {
  const startedAt = new Date().toISOString();
  const results = [];
  for (const s of list) {
    try {
      const r = await s.run();
      results.push({ ...r, id: s.id, group: s.group, name: s.name });
    } catch (e) {
      results.push({
        id: s.id, group: s.group, name: s.name, pass: false,
        expected: 'Scenario runs without crashing',
        actual: `Threw: ${e?.message || e}`,
        model: null, chain: [], costUsd: null, detail: '',
      });
    }
  }
  return {
    results,
    total: results.length,
    passed: results.filter((r) => r.pass).length,
    failed: results.filter((r) => !r.pass).length,
    startedAt,
    finishedAt: new Date().toISOString(),
  };
}

export default { SCENARIOS, SCENARIO_GROUPS, runScenarios, validateTask, routeWithCap, reasonsNamePick, STT_WORKFLOW_ERROR };
