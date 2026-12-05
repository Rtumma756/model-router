/* AI Model Router — orchestration layer (workflows).
   Zero dependencies. Works in the browser (ESM import) and in Node.
   Pure logic + one injected executor: no network calls, no keys, no DOM.

   A workflow is a list of steps; EACH step is routed independently
   through the router's route() / routeModel(), so every step carries its
   own route receipt (uptime, cost, quality, type of work), measured
   cost/latency, and fallback notes. Primitives:
     - sequence: one step's output feeds the next (inputFrom: 'prev').
     - parallel: same task on N models, results compared and merged.
     - per-step fallback: on failure the next model in the step's
       fallback chain takes over automatically — no dropped turn.
     - branch: choose the next step by a simple rule on the workflow
       input or the previous step's output.
   A single call is a workflow with ONE step — runTask() builds that
   def and hands it to the same runWorkflow() executor, so a single
   call and a chain share the routing, fallback, retry, cost/latency
   receipt and run-log shape. That is the unified entry point:
   runTask() for one call, runWorkflow() for a chain, one import.
   Execution is simulated by default (clearly labelled, no keys, no real
   calls). Real execution uses the caller's executor — in the demo app
   that is the existing BYOK key paths (callModel / callVoice).
   Usage:
     import { previewWorkflow, runWorkflow, runTask, WORKFLOW_TEMPLATES } from './orchestrate.js';
     const p = previewWorkflow(WORKFLOW_TEMPLATES[0], { health });
     const log = await runWorkflow(WORKFLOW_TEMPLATES[0], { input: 'Hello', simulate: true });
     const one = await runTask({ type: 'translate', prompt: 'Hello', targetLanguage: 'es' }, { simulate: true });
     // runTask() is a one-step workflow through the same executor —
     // same routing, fallback, receipt and log shape as runWorkflow().
*/

import { route, routeModel, getModel, estimateCost, estimateLatency, TASK_TYPES } from './router.js';

const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* Cut at a word boundary — never split a word in half — and mark the
   cut with an ellipsis. Text that fits passes through untouched. */
export function truncateAtWord(s, n = 80) {
  const t = String(s || '');
  if (t.length <= n) return t;
  const cut = t.slice(0, n);
  const lastSpace = cut.lastIndexOf(' ');
  const base = lastSpace > 0 ? cut.slice(0, lastSpace) : cut;
  return `${base}…`;
}

/* ------------------------------------------------------------------ */
/* Templates                                                           */
/* ------------------------------------------------------------------ */

export const WORKFLOW_TEMPLATES = [
  {
    id: 'translate-doc',
    name: 'Translate a document',
    blurb: 'Extract → translate → review → final. The translate step rides the Groq path proven in JusTalk.',
    inputLabel: 'Document text',
    inputPlaceholder: 'Paste the document text to translate…',
    inputDefault: 'Good morning, how are you? We meet at nine to review the plan.',
    targetLanguage: 'Spanish',
    steps: [
      { id: 'extract', label: 'Extract the text', type: 'chat', inputFrom: 'input' },
      { id: 'translate', label: 'Translate', type: 'translate', inputFrom: 'prev' },
      { id: 'review', label: 'Review & polish', type: 'reason', inputFrom: 'prev' },
      { id: 'final', label: 'Final summary', type: 'summarise', inputFrom: 'prev' },
    ],
  },
  {
    id: 'make-ad',
    name: 'Make an ad',
    blurb: 'Copy → image → voiceover. Mirrors the ad-maker pipeline; the image step runs cheap and quality side by side and keeps the best.',
    inputLabel: 'Ad brief',
    inputPlaceholder: 'What are you advertising? e.g. Cozy coffee shop, morning light, 20% off this weekend.',
    inputDefault: 'Cozy coffee shop, morning light, fresh pastries — 20% off this weekend.',
    steps: [
      { id: 'copy', label: 'Write the ad copy', type: 'chat', inputFrom: 'input' },
      {
        id: 'image', label: 'Make the image', mode: 'parallel', inputFrom: 'prev',
        legs: [
          { id: 'image-cheap', label: 'Cheap image', type: 'image', prefer: 'cheapest' },
          { id: 'image-best', label: 'Quality image', type: 'image', prefer: 'best' },
        ],
      },
      { id: 'voiceover', label: 'Record the voiceover', type: 'voice', needs: 'tts', inputFrom: 'prev' },
    ],
  },
  {
    id: 'research-brief',
    name: 'Research brief',
    blurb: 'Gather → summarise → draft. A long brief takes the long-summary path; a short one skips it.',
    inputLabel: 'Research topic',
    inputPlaceholder: 'What should the brief cover?',
    inputDefault: 'Best free AI models for translation in 2026',
    steps: [
      { id: 'gather', label: 'Gather', type: 'chat', inputFrom: 'input' },
      {
        id: 'long-brief', label: 'Long brief?', mode: 'branch',
        options: ['summarise-long', 'summarise-short'],
        rules: [{ when: { source: 'input', minLength: 120 }, goto: 'summarise-long' }],
        defaultGoto: 'summarise-short',
      },
      { id: 'summarise-long', label: 'Summarise (long brief)', type: 'summarise', inputFrom: 'prev' },
      { id: 'summarise-short', label: 'Summarise (short brief)', type: 'summarise', inputFrom: 'prev' },
      { id: 'draft', label: 'Draft the brief', type: 'chat', inputFrom: 'prev' },
    ],
  },
  {
    id: 'custom',
    name: 'Custom chain',
    blurb: 'Build your own steps from the task types: Chat, Code, Translate, Summarise, Reason, Image, Voice.',
    inputLabel: 'Input',
    inputPlaceholder: 'Input for the first step…',
    inputDefault: '',
    steps: [],
  },
];

export function getTemplate(id) {
  return WORKFLOW_TEMPLATES.find((t) => t.id === id) || null;
}

const STEP_TYPES = ['chat', 'code', 'translate', 'summarise', 'reason', 'image', 'voice'];

/**
 * buildCustomChain(steps, opts) — validate user-built steps and return a
 * workflow definition. steps: [{ label?, type, needs?, targetLanguage? }].
 * Throws on an empty list or an unknown task type. Voice steps default
 * to STT unless needs: 'tts' is given.
 */
export function buildCustomChain(steps, opts = {}) {
  if (!Array.isArray(steps) || steps.length === 0) throw new Error('A custom chain needs at least one step.');
  const norm = steps.map((s, i) => {
    const type = TASK_TYPES.includes(s.type) ? s.type : null;
    if (!type) throw new Error(`Step ${i + 1}: unknown task type "${s.type}". Use one of: ${STEP_TYPES.join(', ')}.`);
    const step = {
      id: s.id || `step-${i + 1}`,
      label: s.label || `${type[0].toUpperCase()}${type.slice(1)}`,
      type,
      inputFrom: i === 0 ? 'input' : 'prev',
    };
    if (type === 'voice') step.needs = s.needs === 'tts' ? 'tts' : 'stt';
    if (type === 'translate') step.targetLanguage = s.targetLanguage || opts.targetLanguage || 'Spanish';
    if (s.prefer) step.prefer = s.prefer;
    // Task-shape flags ride with the step, so a custom chain can ask
    // for a specialist role: architecture (frontier), bulk (workhorse)
    // or smallEdit (Tinsel, small edits only).
    if (s.architecture) step.architecture = true;
    if (s.bulk) step.bulk = true;
    if (s.smallEdit) step.smallEdit = true;
    return step;
  });
  return {
    id: 'custom',
    name: opts.name || 'Custom chain',
    blurb: 'Your own chain — each step routed independently.',
    inputLabel: 'Input',
    inputPlaceholder: 'Input for the first step…',
    inputDefault: '',
    targetLanguage: opts.targetLanguage || 'Spanish',
    steps: norm,
  };
}

/* ------------------------------------------------------------------ */
/* Preview — route every step, run nothing                             */
/* ------------------------------------------------------------------ */

function stepTask(step, input, prevOutput, opts) {
  const prompt = step.inputFrom === 'prev' ? prevOutput : step.prompt || input;
  const task = { type: step.type, prompt };
  if (step.type === 'translate') task.targetLanguage = step.targetLanguage || opts.targetLanguage;
  if (step.type === 'voice') task.needs = step.needs || 'stt';
  if (step.architecture) task.architecture = true;
  if (step.bulk) task.bulk = true;
  if (step.smallEdit) task.smallEdit = true;
  return task;
}

function routeOne(step, input, prevOutput, opts) {
  const task = stepTask(step, input, prevOutput, opts);
  const r = route(task, { allowPaid: opts.allowPaid, health: opts.health, prefer: step.prefer || opts.prefer || 'best', usage: opts.usage });
  return {
    id: step.id, label: step.label, type: step.type, mode: 'sequence',
    model: r.model, provider: r.provider, reasons: r.reasons,
    costEstimate: r.costEstimate, latencyEstimate: r.latencyEstimate,
    qualityTier: r.qualityTier, receipt: r.receipt, fallbackChain: r.fallbackChain,
  };
}

/**
 * previewWorkflow(def, opts) — route each step without executing it.
 * Returns the per-step routed model + reasons BEFORE the run, so the
 * user can see what will happen and what it will cost.
 */
export function previewWorkflow(def, opts = {}) {
  const input = opts.input ?? def.inputDefault ?? '';
  // Chained steps work on the previous step's output. The preview has
  // no output yet, so estimate with the workflow input itself — outputs
  // stay roughly input-sized — so token/cost estimates are real
  // estimates derived from the actual input text, never 0 for a
  // non-empty step. (At run time the real previous output is used.)
  const estPrev = input;
  const steps = (def.steps || []).map((step) => {
    if (step.mode === 'branch') {
      return {
        id: step.id, label: step.label, mode: 'branch',
        rules: step.rules || [], options: step.options || [], defaultGoto: step.defaultGoto || null,
        note: `Chooses the next step by rule (${(step.rules || []).map((r) => describeRule(r)).join('; ') || 'no rules'}), otherwise ${step.defaultGoto || 'continues'}. No model — routing only.`,
      };
    }
    if (step.mode === 'parallel') {
      const legs = (step.legs || []).map((leg) => routeOne({ ...leg, inputFrom: step.inputFrom }, input, estPrev, opts));
      return {
        id: step.id, label: step.label, mode: 'parallel', legs,
        note: `Runs the same task on ${legs.length} models and keeps the best — compared on quality, then cost.`,
      };
    }
    return routeOne(step, input, estPrev, opts);
  });
  return { workflowId: def.id, workflowName: def.name, input, steps };
}

function describeRule(rule) {
  const w = rule.when || {};
  if (typeof rule.when === 'function') return 'custom rule';
  if (w.contains) return `${w.source || 'output'} contains "${w.contains}" → ${rule.goto}`;
  if (w.minLength != null) return `${w.source || 'input'} longer than ${w.minLength} chars → ${rule.goto}`;
  return `rule → ${rule.goto}`;
}

/* ------------------------------------------------------------------ */
/* Simulated execution (no keys, no real calls)                        */
/* ------------------------------------------------------------------ */

function simulatedOutput(step, task, model) {
  const p = truncateAtWord(task.prompt || '', 80);
  const sim = '(Simulated — no key, no real call.)';
  switch (task.type) {
    case 'translate':
      return `[${task.targetLanguage || 'target language'}] ${p} — translated by ${model.label}. ${sim}`;
    case 'code':
      return `// Simulated code from ${model.label} for: "${p}"\n// ${sim}`;
    case 'summarise':
      return `Simulated summary from ${model.label}: the key points of "${p}" ${sim}`;
    case 'reason':
      return `Simulated review from ${model.label}: checked "${p}" — reads well, one small tweak suggested. ${sim}`;
    case 'image':
      return `Simulated image from ${model.label}: a picture of "${p}" would appear here. Add a key for a real image.`;
    case 'voice':
      return task.needs === 'tts'
        ? `Simulated voiceover from ${model.label}: "${p}" ${sim}`
        : `Simulated transcription from ${model.label}: "${p}" ${sim}`;
    case 'chat':
    default:
      return `Simulated reply from ${model.label}: "${p}" ${sim}`;
  }
}

async function defaultExecutor({ step, model, task, fast }) {
  // Simulated execution: a short pause so the run feels real, then a
  // canned result clearly labelled simulated. No network, no key.
  if (!fast) await sleep(Math.min(400, estimateLatency(model, task).ms));
  return { kind: 'text', text: simulatedOutput(step, task, model) };
}

/* ------------------------------------------------------------------ */
/* Branch rules                                                        */
/* ------------------------------------------------------------------ */

function evalBranch(step, { input, prevOutput }) {
  for (const rule of step.rules || []) {
    if (typeof rule.when === 'function') {
      try { if (rule.when({ input, output: prevOutput })) return rule.goto; } catch { /* a bad rule never breaks the run */ }
      continue;
    }
    const w = rule.when || {};
    const text = w.source === 'input' ? input : prevOutput;
    if (w.contains && String(text || '').includes(w.contains)) return rule.goto;
    if (w.minLength != null && String(text || '').length > w.minLength) return rule.goto;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Run                                                                 */
/* ------------------------------------------------------------------ */

/**
 * runWorkflow(def, opts) — execute the workflow, step by step.
 * opts: { input, health, allowPaid, prefer, targetLanguage,
 *   simulate (default true), executor, onStep, onAttempt, fast,
 *   routeOverride, simulateFailures: { stepId: attemptsToFail } (tests only) }
 *   usage — { modelId: requests used today } from usage.js
 *   (getUsageMap): a model whose free-tier allowance is used up is
 *   skipped per step, with the cap named in the step's reasons.
 * executor({ step, model, task, attempt }) -> { kind, text?, dataUrl?, url? }
 *   or throws. Default executor simulates. A real executor is the
 *   caller's BYOK path (demo app: callModel / callVoice with stored keys).
 * onStep(rec) fires after each step completes; onAttempt({ step, model,
 *   attempt, error }) fires when one model in a step's chain fails and
 *   the next one is tried. routeOverride is a pre-computed route()
 *   result — it applies to the single step of a ONE-step workflow only
 *   (runTask passes the route the user already saw, e.g. their
 *   override pick); multi-step workflows always route per step.
 * Returns the run log: per-step results (model, receipt, measured
 * cost/latency, fallback notes) plus totals.
 */
export async function runWorkflow(def, opts = {}) {
  const input = opts.input ?? def.inputDefault ?? '';
  const simulate = opts.simulate !== false;
  const executor = opts.executor || defaultExecutor;
  const onStep = typeof opts.onStep === 'function' ? opts.onStep : null;
  const fast = opts.fast === true;
  const failPlan = opts.simulateFailures || {};
  const log = {
    id: `wf-${Date.now().toString(36)}`,
    workflowId: def.id,
    workflowName: def.name,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    simulated: simulate,
    status: 'completed',
    steps: [],
    totals: { costUsd: 0, latencyMs: 0, fallbacks: 0, stepsRun: 0, stepsSkipped: 0 },
  };
  const steps = def.steps || [];
  const skipped = new Set();
  let prevOutput = '';
  let i = 0;
  const visited = new Set();
  // A pre-computed route applies to the single step of a one-step
  // workflow only — never to a multi-step chain.
  const routeOverride = steps.length === 1 ? (opts.routeOverride || null) : null;

  while (i < steps.length) {
    const step = steps[i];
    if (visited.has(step.id)) break; // a branch loop never hangs the run
    visited.add(step.id);

    if (skipped.has(step.id)) {
      const rec = { id: step.id, label: step.label, mode: step.mode || 'sequence', status: 'skipped', note: 'Not taken — the branch chose the other path.' };
      log.steps.push(rec);
      log.totals.stepsSkipped++;
      onStep?.(rec);
      i++;
      continue;
    }

    if (step.mode === 'branch') {
      const target = evalBranch(step, { input, prevOutput });
      const goto = target || step.defaultGoto;
      const rec = {
        id: step.id, label: step.label, mode: 'branch', status: 'branched',
        note: target
          ? `Rule matched (${describeRule((step.rules || []).find((r) => r.goto === target) || {})}) — next step: ${goto}.`
          : `No rule matched — default next step: ${goto || 'end'}.`,
        goto: goto || null,
      };
      log.steps.push(rec);
      onStep?.(rec);
      for (const opt of step.options || []) if (opt !== goto) skipped.add(opt);
      // Continue linearly: the skipped set logs the untaken option as
      // 'skipped' when the loop reaches it, so the run log shows both
      // paths — the one taken and the one not taken. (Jumping straight
      // to the goto index would silently drop the skipped step.)
      i++;
      continue;
    }

    if (step.mode === 'parallel') {
      const rec = await runParallelStep(step, { input, prevOutput, opts, simulate, executor, fast, failPlan, log, routeOverride });
      log.steps.push(rec);
      log.totals.stepsRun++;
      if (rec.status === 'failed') { log.status = 'failed'; break; }
      prevOutput = rec.output || prevOutput;
      onStep?.(rec);
      i++;
      continue;
    }

    const rec = await runSequenceStep(step, { input, prevOutput, opts, simulate, executor, fast, failPlan, log, routeOverride });
    log.steps.push(rec);
    log.totals.stepsRun++;
    if (rec.status === 'failed') { log.status = 'failed'; break; }
    prevOutput = rec.output || prevOutput;
    onStep?.(rec);
    i++;
  }

  log.finishedAt = new Date().toISOString();
  log.totals.costUsd = Math.round(log.steps.reduce((s, r) => s + (r.costUsd || 0), 0) * 1e6) / 1e6;
  log.totals.latencyMs = log.steps.reduce((s, r) => s + (r.latencyMs || 0), 0);
  log.totals.fallbacks = log.steps.reduce((s, r) => s + (r.fallback?.tried?.length || 0), 0);
  return log;
}

/* ------------------------------------------------------------------ */
/* runTask — a single call IS a one-step workflow                      */
/* ------------------------------------------------------------------ */

/**
 * runTask(task, opts) — the unified single-call entry point.
 * A single call is a workflow with one step: it goes through the SAME
 * executor as runWorkflow(), so it gets the same per-step routing via
 * route() / routeModel(), the same fallback chain (next model on
 * failure — no dropped turn), the same measured cost/latency, and the
 * same run-log shape. The log carries kind: 'single' (and the task
 * itself) so the shared jobs record can tell it apart from a chain.
 * opts: { health, allowPaid, prefer, override (model id — the user's
 *   pick from the alternates), routeOverride (a route() result the
 *   caller already displayed — wins over override), simulate (default
 *   true), executor, onStep, onAttempt, fast, simulateFailures }.
 * The executor is the caller's BYOK path; the default executor
 * simulates (no keys, no real calls). STT steps keep their honest
 * limit: a live mic recording belongs to the Single-route Run step —
 * the app's real executor records there; a workflow executor that
 * cannot record must throw a plain-words error, and the run stops
 * at that step instead of failing silently.
 * Returns the run log — same shape as runWorkflow().
 */
export async function runTask(task, opts = {}) {
  const type = TASK_TYPES.includes(task?.type) ? task.type : 'chat';
  const step = {
    id: 'step-1',
    label: opts.label || `${type[0].toUpperCase()}${type.slice(1)}`,
    type,
    inputFrom: 'input',
  };
  if (type === 'translate') step.targetLanguage = task.targetLanguage || opts.targetLanguage || 'Spanish';
  if (type === 'voice') step.needs = task.needs || 'stt';
  if (opts.prefer) step.prefer = opts.prefer;
  // Task-shape flags ride on the step, so runTask honours the same
  // specialist roles route() does (architecture / bulk / smallEdit).
  if (task.architecture) step.architecture = true;
  if (task.bulk) step.bulk = true;
  if (task.smallEdit) step.smallEdit = true;
  const def = {
    id: 'single',
    name: opts.name || `Single ${type} call`,
    blurb: 'One routed call — a workflow with a single step.',
    inputLabel: 'Input',
    inputPlaceholder: '',
    inputDefault: task.prompt || '',
    steps: [step],
  };
  const routeOpts = { allowPaid: opts.allowPaid, health: opts.health, prefer: opts.prefer || 'best', usage: opts.usage };
  // Honour a user override exactly as the app's Step 2 does: the forced
  // model leads the chain and all four reasons re-derive from it. A
  // forced model that can no longer run (down, wrong kind, paid without
  // opt-in) returns null here, and the run falls back to route(). The
  // caller may also hand over the route it already displayed
  // (opts.routeOverride) — that wins, so the run uses exactly the
  // route the user saw.
  const routeOverride = opts.routeOverride || (opts.override
    ? routeModel(opts.override, { type, prompt: task.prompt || '', targetLanguage: step.targetLanguage, needs: step.needs }, routeOpts)
    : null);
  const log = await runWorkflow(def, {
    input: task.prompt || '',
    health: opts.health, allowPaid: opts.allowPaid, prefer: opts.prefer,
    usage: opts.usage,
    targetLanguage: step.targetLanguage, simulate: opts.simulate !== false,
    executor: opts.executor, onStep: opts.onStep, onAttempt: opts.onAttempt,
    fast: opts.fast, simulateFailures: opts.simulateFailures, routeOverride,
  });
  log.kind = 'single';
  log.task = { type, prompt: task.prompt || '', targetLanguage: step.targetLanguage, needs: step.needs };
  if (log.status === 'failed' && log.steps[0]?.note) {
    // A single call has no "next step" — drop the workflow sentence.
    log.steps[0].note = log.steps[0].note.replace(/\. The workflow stops here.*$/, '.');
  }
  return log;
}

async function runSequenceStep(step, { input, prevOutput, opts, simulate, executor, fast, failPlan, log, routeOverride }) {
  const task = stepTask(step, input, prevOutput, opts);
  // A one-step workflow may carry the route the user already saw (an
  // override pick); everything else routes fresh, per step.
  const r = routeOverride || route(task, { allowPaid: opts.allowPaid, health: opts.health, prefer: step.prefer || opts.prefer || 'best', usage: opts.usage });
  const rec = {
    id: step.id, label: step.label, type: step.type, mode: 'sequence',
    status: 'failed', simulated: simulate, route: r, model: null, provider: null,
    costUsd: 0, latencyMs: 0, output: '', fallback: { tried: [], note: null },
  };
  if (!r.model) {
    rec.note = 'No route available for this step — every provider that can do this is down or excluded.';
    return rec;
  }
  const t0 = now();
  let lastError = null;
  for (let attempt = 0; attempt < r.fallbackChain.length; attempt++) {
    const modelId = r.fallbackChain[attempt];
    const model = getModel(modelId);
    if (!model) continue;
    try {
      if (simulate && (failPlan[step.id] || 0) > attempt) throw new Error(`Simulated failure of ${model.label} (test plan).`);
      const out = await executor({ step, model, task, attempt });
      const ms = Math.round(now() - t0);
      rec.status = 'completed';
      rec.model = model.id;
      rec.provider = model.provider;
      rec.output = out?.text || out?.dataUrl || out?.url || '';
      rec.outputKind = out?.kind || 'text';
      rec.dataUrl = out?.dataUrl || null;
      rec.audioUrl = out?.kind === 'audio' ? out.url : null;
      rec.costUsd = estimateCost(model, task).amount;
      rec.latencyMs = ms;
      rec.receipt = r.receipt;
      if (attempt > 0) {
        rec.fallback.note = `${model.label} took over after ${attempt} failure${attempt > 1 ? 's' : ''} (${lastError?.message || 'error'}) — no dropped turn.`;
      }
      return rec;
    } catch (e) {
      lastError = e;
      rec.fallback.tried.push(modelId);
      // The caller may show the handover live ("Groq failed — trying
      // Gemini…"); the log's fallback note covers it afterwards.
      opts.onAttempt?.({ step, model, attempt, error: e });
    }
  }
  rec.latencyMs = Math.round(now() - t0);
  rec.note = `Every model in the chain failed (${lastError?.message || 'no model could run'}). The workflow stops here — the next step has no input.`;
  return rec;
}

async function runParallelStep(step, { input, prevOutput, opts, simulate, executor, fast, failPlan, log, routeOverride }) {
  const legs = step.legs || [];
  const legResults = [];
  for (const leg of legs) {
    const legStep = { ...leg, inputFrom: step.inputFrom };
    const rec = await runSequenceStep(legStep, { input, prevOutput, opts, simulate, executor, fast, failPlan, log, routeOverride: null });
    legResults.push(rec);
  }
  const ok = legResults.filter((r) => r.status === 'completed');
  const rec = {
    id: step.id, label: step.label, mode: 'parallel', status: ok.length ? 'completed' : 'failed',
    simulated: simulate, legs: legResults,
    costUsd: legResults.reduce((s, r) => s + (r.costUsd || 0), 0),
    latencyMs: Math.max(0, ...legResults.map((r) => r.latencyMs || 0)),
    output: '', fallback: { tried: [], note: null },
  };
  if (!ok.length) {
    rec.note = 'Every parallel leg failed — the workflow stops here.';
    return rec;
  }
  // Merge: keep the best-quality leg; cost breaks ties. The comparison
  // stays visible in the log — nothing is silently dropped.
  const ranked = [...ok].sort((a, b) => {
    const qa = getModel(a.model)?.quality?.[a.type] || 0;
    const qb = getModel(b.model)?.quality?.[b.type] || 0;
    return qb - qa || (a.costUsd || 0) - (b.costUsd || 0);
  });
  const kept = ranked[0];
  rec.model = kept.model;
  rec.provider = kept.provider;
  rec.output = kept.output;
  rec.outputKind = kept.outputKind;
  rec.dataUrl = kept.dataUrl || null;
  rec.audioUrl = kept.audioUrl || null;
  rec.receipt = kept.receipt;
  rec.mergedFrom = ok.map((r) => ({ model: r.model, costUsd: r.costUsd, latencyMs: r.latencyMs }));
  rec.note = ok.length > 1
    ? `Compared ${ok.length} models — kept ${getModel(kept.model).label} (best quality for ${step.legs[0]?.type || 'this work'}${ranked.length > 1 ? `; also ran ${ranked.slice(1).map((r) => getModel(r.model).label).join(', ')}` : ''}).`
    : `Only ${getModel(kept.model).label} completed — kept it.`;
  rec.fallback.tried = legResults.flatMap((r) => r.fallback?.tried || []);
  return rec;
}

/* ------------------------------------------------------------------ */
/* Log helpers                                                         */
/* ------------------------------------------------------------------ */

export function workflowTotals(log) {
  return {
    costUsd: log.totals?.costUsd ?? 0,
    latencyMs: log.totals?.latencyMs ?? 0,
    stepsRun: log.totals?.stepsRun ?? 0,
    stepsSkipped: log.totals?.stepsSkipped ?? 0,
    fallbacks: log.totals?.fallbacks ?? 0,
    status: log.status,
    simulated: log.simulated,
  };
}

export function exportLogJSON(log) {
  return JSON.stringify(log, null, 2);
}

export function formatLogText(log) {
  const lines = [
    `Workflow run: ${log.workflowName} (${log.workflowId})`,
    `Run id: ${log.id} · ${log.startedAt} → ${log.finishedAt || '—'}`,
    `Status: ${log.status}${log.simulated ? ' · SIMULATED (no key, no real call)' : ' · real execution (BYOK)'}`,
    '',
  ];
  for (const s of log.steps) {
    lines.push(`— ${s.label} [${s.mode || 'sequence'}] — ${s.status}`);
    if (s.model) lines.push(`  model: ${s.model} (${s.provider})`);
    if (s.costUsd != null && s.status === 'completed') lines.push(`  cost: $${Number(s.costUsd).toFixed(5)} · latency: ${s.latencyMs}ms`);
    if (s.fallback?.note) lines.push(`  fallback: ${s.fallback.note}`);
    if (s.note) lines.push(`  note: ${s.note}`);
    if (s.output) lines.push(`  output: ${truncateAtWord(String(s.output), 160)}`);
    if (s.legs) for (const l of s.legs) lines.push(`  leg ${l.label}: ${l.status} — ${l.model || 'no model'} · $${Number(l.costUsd || 0).toFixed(5)} · ${l.latencyMs || 0}ms`);
  }
  lines.push('');
  lines.push(`Totals: $${Number(log.totals?.costUsd || 0).toFixed(5)} · ${log.totals?.latencyMs || 0}ms · ${log.totals?.stepsRun || 0} steps run, ${log.totals?.stepsSkipped || 0} skipped, ${log.totals?.fallbacks || 0} fallbacks.`);
  return lines.join('\n');
}

export default {
  WORKFLOW_TEMPLATES, getTemplate, buildCustomChain,
  previewWorkflow, runWorkflow, runTask, workflowTotals, exportLogJSON, formatLogText,
  truncateAtWord,
};
