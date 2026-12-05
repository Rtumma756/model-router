/* AI Model Router — one shared jobs record.
   Zero dependencies. Works in the browser (ESM import) and in Node.
   Pure logic + one injected storage object: no network calls, no keys,
   no DOM.

   A job is the ONE entry shape for every run — a single call and a
   multi-step workflow alike. Both come from the same executor
   (runTask() is a one-step workflow), so both logs already share the
   runWorkflow() shape; normalizeJob() is the one place that shape is
   turned into a Jobs-view row:

     { id, kind: 'single' | 'workflow', name, status, simulated,
       startedAt, finishedAt, models: [model ids], costUsd, latencyMs,
       stepsRun, stepsSkipped, fallbacks, log }

   The full run log rides along inside `log` — the receipt, per-step
   results and totals — so a Jobs row always links back to its log.
   Storage is injected (localStorage in the app, a plain memory object
   in tests) so the module never touches the DOM or the network.
   Usage:
     import { addJob, readJobs, clearJobs, jobTotals } from './jobs.js';
     addJob(localStorage, log); // log from runTask() or runWorkflow()
*/

export const JOBS_VERSION = 1;
export const JOBS_CAP = 50;

function isStorage(s) {
  return s && typeof s.getItem === 'function' && typeof s.setItem === 'function';
}

/* Memory storage for Node / tests — same getItem/setItem/removeItem
   shape as localStorage, so the store functions take either. */
export function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

function readRaw(storage, key) {
  if (!isStorage(storage)) return null;
  try { return JSON.parse(storage.getItem(key) || 'null'); } catch { return null; }
}

function writeRaw(storage, key, value) {
  if (!isStorage(storage)) return false;
  try { storage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

/**
 * normalizeJob(log) — one entry shape for both kinds of run.
 * A single-call log carries kind: 'single' (set by runTask()); a
 * workflow log has no kind and normalises to 'workflow'. The models
 * list is the distinct models that actually ran, in order.
 */
export function normalizeJob(log) {
  const steps = Array.isArray(log?.steps) ? log.steps : [];
  const models = [];
  for (const s of steps) {
    // Parallel legs ran models too — count them, not just the merged pick.
    for (const leg of s.legs || []) {
      if (leg.model && !models.includes(leg.model)) models.push(leg.model);
      else if (!leg.model && leg.modelLabel && !models.includes(leg.modelLabel)) models.push(leg.modelLabel);
    }
    if (s.model && !models.includes(s.model)) models.push(s.model);
    // Migrated legacy history kept the model LABEL, not an id — it
    // still reads right in the Jobs view, which shows labels.
    else if (!s.model && s.modelLabel && !models.includes(s.modelLabel)) models.push(s.modelLabel);
  }
  const t = log?.totals || {};
  return {
    id: log?.id || `job-${Date.now().toString(36)}`,
    kind: log?.kind === 'single' ? 'single' : 'workflow',
    name: log?.workflowName || log?.name || 'Run',
    status: log?.status || 'completed',
    simulated: log?.simulated === true,
    startedAt: log?.startedAt || null,
    finishedAt: log?.finishedAt || null,
    models,
    costUsd: typeof t.costUsd === 'number' ? t.costUsd : steps.reduce((a, s) => a + (s.costUsd || 0), 0),
    latencyMs: typeof t.latencyMs === 'number' ? t.latencyMs : steps.reduce((a, s) => a + (s.latencyMs || 0), 0),
    stepsRun: typeof t.stepsRun === 'number' ? t.stepsRun : steps.filter((s) => s.status === 'completed').length,
    stepsSkipped: typeof t.stepsSkipped === 'number' ? t.stepsSkipped : steps.filter((s) => s.status === 'skipped').length,
    fallbacks: typeof t.fallbacks === 'number' ? t.fallbacks : steps.reduce((a, s) => a + (s.fallback?.tried?.length || 0), 0),
    log,
  };
}

/** readJobs(storage, key) — newest first, [] when empty or unreadable. */
export function readJobs(storage, key = 'model-router-jobs') {
  const raw = readRaw(storage, key);
  if (!raw || !Array.isArray(raw.jobs)) return [];
  return raw.jobs;
}

/** writeJobs(storage, jobs, key) — newest first, capped at JOBS_CAP. */
export function writeJobs(storage, jobs, key = 'model-router-jobs') {
  const list = Array.isArray(jobs) ? jobs.slice(0, JOBS_CAP) : [];
  return writeRaw(storage, key, { version: JOBS_VERSION, jobs: list });
}

/** addJob(storage, log) — normalise and prepend; returns the entry. */
export function addJob(storage, log, key = 'model-router-jobs') {
  const entry = normalizeJob(log);
  const jobs = readJobs(storage, key).filter((j) => j.id !== entry.id);
  jobs.unshift(entry);
  writeJobs(storage, jobs, key);
  return entry;
}

/**
 * clearJobs(storage, kind?) — remove every job, or only one kind
 * ('single' clears the Step-3 History panel; 'workflow' clears
 * workflow runs). Returns how many were removed.
 */
export function clearJobs(storage, kind, key = 'model-router-jobs') {
  const jobs = readJobs(storage, key);
  const kept = kind ? jobs.filter((j) => j.kind !== kind) : [];
  writeJobs(storage, kept, key);
  return jobs.length - kept.length;
}

/** jobTotals(jobs) — one-line roll-up for the Jobs view header. */
export function jobTotals(jobs) {
  const list = Array.isArray(jobs) ? jobs : [];
  return {
    runs: list.length,
    singles: list.filter((j) => j.kind === 'single').length,
    workflows: list.filter((j) => j.kind === 'workflow').length,
    costUsd: Math.round(list.reduce((a, j) => a + (j.costUsd || 0), 0) * 1e6) / 1e6,
    latencyMs: list.reduce((a, j) => a + (j.latencyMs || 0), 0),
    fallbacks: list.reduce((a, j) => a + (j.fallbacks || 0), 0),
  };
}

/**
 * migrateLegacyHistory(storage, legacyKey, jobsKey) — one-time move of
 * the old Step-3 history record ({type, model, cost, latencyMs,
 * fallback, simulated, at}) into the shared jobs record as single-kind
 * jobs with a synthesised one-step log. The legacy key is removed
 * after a successful move, so there is exactly one record afterwards.
 * Returns how many entries were migrated (0 when nothing to move).
 */
export function migrateLegacyHistory(storage, legacyKey = 'model-router-history', jobsKey = 'model-router-jobs') {
  if (!isStorage(storage)) return 0;
  const legacy = readRaw(storage, legacyKey);
  if (!Array.isArray(legacy) || legacy.length === 0) return 0;
  let moved = 0;
  for (const h of legacy) {
    // A corrupt entry (null, a string, a half-written record) must never
    // kill the migration — or the boot that runs it. Skip it, keep
    // migrating the rest; the legacy key is still removed below so a bad
    // entry cannot wedge every later boot.
    if (!h || typeof h !== 'object') continue;
    try {
      const cost = typeof h.costUsd === 'number' ? h.costUsd : 0;
      const log = {
        id: `wf-legacy-${moved}-${Date.now().toString(36)}`,
        kind: 'single',
        workflowId: 'single',
        workflowName: `Single ${h.type || 'chat'} call`,
        startedAt: h.at || null,
        finishedAt: h.at || null,
        simulated: h.simulated === true,
        status: 'completed',
        steps: [{
          id: 'step-1', label: h.type || 'chat', type: h.type || 'chat', mode: 'sequence',
          status: 'completed', simulated: h.simulated === true,
          model: h.modelId || null, provider: null,
          costUsd: cost, latencyMs: h.latencyMs || 0, output: '',
          fallback: { tried: [], note: h.fallback ? 'Fell back to the next model in the chain.' : null },
        }],
        totals: { costUsd: cost, latencyMs: h.latencyMs || 0, fallbacks: h.fallback ? 1 : 0, stepsRun: 1, stepsSkipped: 0 },
      };
      // The old record kept the model LABEL (e.g. "Groq gpt-oss-120b");
      // keep it as the step label so the migrated row still reads right.
      if (typeof h.model === 'string') log.steps[0].modelLabel = h.model;
      addJob(storage, log, jobsKey);
      moved++;
    } catch { /* one bad entry never stops the rest */ }
  }
  try { storage.removeItem(legacyKey); } catch { /* already gone */ }
  return moved;
}

export default { JOBS_VERSION, JOBS_CAP, memoryStorage, normalizeJob, readJobs, writeJobs, addJob, clearJobs, jobTotals, migrateLegacyHistory };
