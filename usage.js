/* AI Model Router — free-tier usage tracking (demo allowance).
   Zero dependencies. Works in the browser (ESM import) and in Node.
   Pure counters + one injected storage: no network calls, no keys,
   no DOM — the app passes localStorage, tests pass a memory store
   (jobs.js memoryStorage) or nothing at all.

   The contract (see docs/INTEGRATION.md):
     - One counter per model per provider-day, in localStorage
       `model-router-usage`. A completed run — real or simulated —
       records one use of the model that ran it. Simulated runs count:
       the demo's allowance IS the demo, so a cap has to bite in the
       demo too.
     - The "day" follows the model's own reset rule, from its
       freeLimits: 'midnight-pacific' (Gemini — the per-project day
       ends at midnight Pacific) or 'daily' (UTC day). A model with no
       rpd cap (Tinsel: no published limit) is never counted.
     - route() stays pure and testable: it takes the counts as
       opts.usage — a plain { modelId: used } map from getUsageMap().
       This module never calls route() and route() never touches
       storage; the app is the only bridge between the two.
     - Reset is a demo control, not a cheat: it clears the local
       counters only. The provider's real allowance is untouched —
       the demo cannot spend (or un-spend) anything real.

   Usage:
     import { createUsageStore, getUsageMap, recordUse, resetUsage, usageRows } from './usage.js';
     const store = createUsageStore(localStorage);
     const r = route(task, { usage: getUsageMap(store) });
     recordUse(store, r.model); // after a completed run
     usageRows(store); // [{ id, label, used, limit, remaining, reset, limitText, caveats }]
*/

import { MODELS, getModel, freeLimitText, freeLimitResetLabel } from './router.js';

export const USAGE_LS_KEY = 'model-router-usage';

/**
 * dayKeyFor(reset, now) — the "today" bucket for a reset rule.
 * 'midnight-pacific' uses the date in America/Los_Angeles; 'daily'
 * (and anything else) uses the UTC date. Returns 'YYYY-MM-DD'.
 */
export function dayKeyFor(reset, now = new Date()) {
  if (reset === 'midnight-pacific') {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(now);
  }
  return new Date(now).toISOString().slice(0, 10);
}

export function resetLabelFor(reset) {
  return freeLimitResetLabel(reset);
}

function blankData() {
  return { v: 1, days: {} };
}

/**
 * createUsageStore(storage) — storage is localStorage-like
 * ({ getItem, setItem, removeItem }) or null for an in-memory store.
 * The store object is the only state; every function takes it.
 */
export function createUsageStore(storage = null) {
  return { storage, mem: blankData() };
}

function readData(store) {
  if (store.storage) {
    try {
      const v = JSON.parse(store.storage.getItem(USAGE_LS_KEY) || 'null');
      if (v && typeof v === 'object' && v.days && typeof v.days === 'object') return v;
    } catch { /* corrupt record: start clean, never throw at boot */ }
    return blankData();
  }
  return store.mem;
}

function writeData(store, data) {
  if (store.storage) {
    try { store.storage.setItem(USAGE_LS_KEY, JSON.stringify(data)); } catch { /* storage full/blocked: counts are best-effort */ }
  } else {
    store.mem = data;
  }
}

// Drop day buckets older than yesterday (both reset rules) so the
// record never grows: only today and yesterday can still be read.
function prune(data, now = new Date()) {
  const keep = new Set([dayKeyFor('daily', now), dayKeyFor('midnight-pacific', now),
    dayKeyFor('daily', new Date(now.getTime() - 86400000)),
    dayKeyFor('midnight-pacific', new Date(now.getTime() - 86400000))]);
  for (const day of Object.keys(data.days || {})) {
    if (!keep.has(day)) delete data.days[day];
  }
  return data;
}

/**
 * getUsageMap(store, now) — { modelId: requests used today } for
 * every model with a daily cap. Models without an rpd cap are absent:
 * route() treats a missing entry as 0, and 0 is never >= a cap.
 */
export function getUsageMap(store, now = new Date()) {
  const data = readData(store);
  const out = {};
  for (const m of MODELS) {
    const rpd = m.freeLimits?.rpd;
    if (rpd == null) continue;
    const day = dayKeyFor(m.freeLimits.reset, now);
    out[m.id] = (data.days?.[day]?.[m.id]) || 0;
  }
  return out;
}

/**
 * recordUse(store, modelId, now) — one completed run used this model.
 * No-op (returns 0) for an unknown id or a model with no daily cap.
 * Returns the new used-today count for the model.
 */
export function recordUse(store, modelId, now = new Date()) {
  const m = getModel(modelId);
  if (!m || m.freeLimits?.rpd == null) return 0;
  const data = prune(readData(store), now);
  const day = dayKeyFor(m.freeLimits.reset, now);
  data.days[day] = data.days[day] || {};
  data.days[day][modelId] = (data.days[day][modelId] || 0) + 1;
  writeData(store, data);
  return data.days[day][modelId];
}

/** resetUsage(store) — clear all demo counters (the Reset button). */
export function resetUsage(store) {
  writeData(store, blankData());
}

/** remainingFor(model, used) — requests left today, or null when uncapped. */
export function remainingFor(model, used) {
  const rpd = model?.freeLimits?.rpd;
  if (rpd == null) return null;
  return Math.max(0, rpd - (used || 0));
}

/**
 * usageRows(store, now) — one row per model that carries freeLimits
 * (the Dec 5 models + ERNIE): label, used/limit/remaining today, the
 * reset rule, the plain-words limit text and the caveats, for the UI.
 */
export function usageRows(store, now = new Date()) {
  const map = getUsageMap(store, now);
  return MODELS.filter((m) => m.freeLimits).map((m) => {
    const used = map[m.id] || 0;
    return {
      id: m.id,
      label: m.label,
      provider: m.provider,
      used,
      limit: m.freeLimits.rpd ?? null,
      remaining: remainingFor(m, used),
      reset: m.freeLimits.reset ? resetLabelFor(m.freeLimits.reset) : null,
      limitText: freeLimitText(m),
      caveats: m.caveats || [],
    };
  });
}

export default { USAGE_LS_KEY, createUsageStore, getUsageMap, recordUse, resetUsage, remainingFor, usageRows, dayKeyFor, resetLabelFor };
