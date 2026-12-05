/* Model Router demo app — 3-step UI over router.js.
   Keys: BYOK only, localStorage, never sent anywhere except the provider
   the user chose. No key is needed to see a route. */
import { route, routeModel, MODELS, getModel, estimateCost, estimateLatency, freeLimitText, swipeDirection } from './router.js?v=__BUILD_SHA__';
import { WORKFLOW_TEMPLATES, getTemplate, buildCustomChain, previewWorkflow, runWorkflow, runTask, exportLogJSON } from './orchestrate.js?v=__BUILD_SHA__';
import { addJob, readJobs, clearJobs, jobTotals, migrateLegacyHistory } from './jobs.js?v=__BUILD_SHA__';
import { createUsageStore, getUsageMap, recordUse, resetUsage, usageRows } from './usage.js?v=__BUILD_SHA__';
import { runScenarios, SCENARIOS } from './scenarios.js?v=__BUILD_SHA__';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const HEALTH_URL = '/api/health';
const HEALTH_TTL = 5 * 60 * 1000;
// A stalled probe must fail fast: on a flaky mobile connection a hung
// fetch used to leave the health dots on "Checking…" forever. 8s is
// generous for a probe that normally answers in ~1s.
const HEALTH_TIMEOUT_MS = 8000;
const LS_KEYS = 'model-router-keys';
const LS_HEALTH = 'model-router-health';
const LS_HISTORY = 'model-router-history';
const LS_JOBS = 'model-router-jobs'; // the ONE shared record: every run,
// single call or workflow, is a job in this store (jobs.js).

const KEY_PROVIDERS = [
  { id: 'gemini', label: 'Google Gemini', hint: 'AI Studio key' },
  { id: 'groq', label: 'Groq', hint: 'Groq console key' },
  { id: 'openrouter', label: 'OpenRouter', hint: 'OpenRouter key' },
  { id: 'mistral', label: 'Mistral', hint: 'Mistral key' },
  { id: 'nvidia', label: 'NVIDIA (build.nvidia.com)', hint: 'NVIDIA API key' },
  { id: 'google-tts', label: 'Google Cloud TTS', hint: 'Google Cloud key (same as Gemini)' },
];

const INITIAL_PROMPT = 'Translate "Good morning, how are you?" into Spanish.';

const state = {
  type: 'translate',
  prompt: '',
  lang: 'Spanish',
  voiceNeed: 'stt',
  prefer: 'best',
  allowPaid: false,
  architecture: false, // task shape: deep reasoning — frontier model
  bulk: false, // task shape: many calls — high-volume workhorse
  smallEdit: false, // task shape: small repetitive edit — small fast model
  health: {}, // provider -> 'up'|'down'|'unknown'
  healthCheckedAt: null,
  current: null, // last route() result
  override: null, // model id chosen by the user
  step: 1,
};
// Free-tier demo usage: browser-side per-model per-day counters
// (usage.js). A completed run records one use of the model that ran
// it; route() reads the map and skips an exhausted allowance.
const usageStore = createUsageStore(localStorage);
let mode = 'route'; // 'route' = 3-step single route, 'workflows' = orchestration

// ---------- storage helpers ----------
function loadJSON(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v ?? fallback; } catch { return fallback; }
}
function saveJSON(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch {} }
const getKeys = () => loadJSON(LS_KEYS, {});
const getKey = (provider) => getKeys()[provider] || '';
const setKey = (provider, value) => { const k = getKeys(); if (value) k[provider] = value; else delete k[provider]; saveJSON(LS_KEYS, k); };

// ---------- health ----------
async function fetchHealth() {
  const cached = loadJSON(LS_HEALTH, null);
  if (cached && Date.now() - cached.at < HEALTH_TTL) return cached;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  try {
    const r = await fetch(HEALTH_URL, { signal: controller.signal });
    if (!r.ok) throw new Error('health ' + r.status);
    const data = await r.json();
    const out = { at: Date.now(), providers: {} };
    for (const p of data.providers || []) out.providers[p.id] = p.status;
    saveJSON(LS_HEALTH, out);
    return out;
  } catch {
    // Probe unreachable: every provider reads "unknown" and routing
    // proceeds by cost/quality as normal — health NEVER blocks routing.
    return { at: Date.now(), providers: {}, unreachable: true };
  } finally {
    clearTimeout(timer);
  }
}

async function refreshHealth() {
  const h = await fetchHealth();
  state.health = h.providers || {};
  state.healthCheckedAt = h.at;
  renderHealth(h.unreachable);
  if (state.step === 2) renderRoute();
}

function renderHealth(unreachable) {
  const dots = $('#health-dots');
  const ids = ['gemini', 'groq', 'openrouter', 'mistral', 'fal', 'google-tts'];
  const labels = { gemini: 'Gemini', groq: 'Groq', openrouter: 'OpenRouter', mistral: 'Mistral', fal: 'FLUX', 'google-tts': 'Google TTS' };
  dots.innerHTML = ids.map((id) => {
    const s = state.health[id] || 'unknown';
    return `<span class="dot ${s}" title="${labels[id]}: ${s}"><i></i>${labels[id]}</span>`;
  }).join('');
  $('#health-time').textContent = unreachable
    ? 'probe unreachable — routing on cost/quality'
    : state.healthCheckedAt ? 'checked ' + new Date(state.healthCheckedAt).toLocaleTimeString() : '';
}

// ---------- build version ----------
// The deploy stamps the running build's short SHA into
// <meta name="build-sha"> and writes the same SHA to version.json.
// When the live build moves on, a phone holding a stale cached copy
// shows a plain prompt to refresh — never an auto-reload, and never
// a silent old build. Local/dev copies carry the __BUILD_SHA__
// placeholder, so the check stays off there.
const BUILD_SHA = document.querySelector('meta[name="build-sha"]')?.content || '';
let pendingVersionSha = '';
let dismissedVersionSha = '';
async function checkVersion() {
  if (!BUILD_SHA || BUILD_SHA === '__BUILD_SHA__') return;
  let remote;
  try {
    const r = await fetch('version.json', { cache: 'no-store' });
    if (!r.ok) return;
    remote = await r.json();
  } catch { return; } // offline / unreachable: stay silent, never block
  const remoteSha = remote?.sha || remote?.short || '';
  if (!remoteSha || remoteSha === BUILD_SHA || (remote?.short && remote.short === BUILD_SHA)) return;
  if (remoteSha === dismissedVersionSha) return;
  pendingVersionSha = remoteSha;
  $('#version-banner').classList.remove('hidden');
}
$('#btn-version-refresh').addEventListener('click', () => location.reload());
$('#btn-version-dismiss').addEventListener('click', () => {
  dismissedVersionSha = pendingVersionSha;
  $('#version-banner').classList.add('hidden');
});
// A stale tab that sat open in the background re-checks when it comes
// back to the foreground — the moment a user would tap Jobs and wonder
// why nothing happens.
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkVersion(); });

// ---------- steps / swipe ----------
function gotoStep(n) {
  state.step = n;
  $$('.step').forEach((s) => s.classList.toggle('active', Number(s.dataset.step || s.id.split('-')[1]) === n));
  $$('.step-dot').forEach((d) => d.classList.toggle('active', Number(d.dataset.step) === n));
  window.scrollTo({ top: 0 });
  if (n === 2) renderRoute();
  if (n === 3) renderRun();
}
// Unified Pointer Events swipe (touch + mouse), document-level so drags
// starting outside the centred column still work; drags starting on
// inputs/text fields never navigate.
let drag = null;
document.addEventListener('pointerdown', (e) => {
  if (e.target.closest('input, textarea, select, button, a, summary, .sheet')) return;
  drag = { x: e.clientX, y: e.clientY, moved: false };
});
document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 8) drag.moved = true;
});
document.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const dir = swipeDirection(e.clientX - drag.x, e.clientY - drag.y);
  drag = null;
  if (dir === 0) return;
  if (mode !== 'route') return; // swipe navigates the 3 steps only, not Workflows
  const next = state.step + (dir === -1 ? 1 : -1);
  if (next >= 1 && next <= 3) gotoStep(next);
});
$$('[data-goto]').forEach((b) => b.addEventListener('click', () => gotoStep(Number(b.dataset.goto))));
$$('.step-dot').forEach((b) => b.addEventListener('click', () => gotoStep(Number(b.dataset.step))));

// ---------- step 1 ----------
// Task-shape toggles: only the shapes that make sense for the task
// type are offered — architecture for code/reason, bulk for
// chat/code/reason, small edit for code only. The router ignores a
// shape flag on a task it cannot apply to, so a stale flag can never
// leak into another task type's route.
function renderShapeRows() {
  $('#shape-architecture-row').classList.toggle('hidden', !['code', 'reason'].includes(state.type));
  $('#shape-bulk-row').classList.toggle('hidden', !['chat', 'code', 'reason'].includes(state.type));
  $('#shape-smalledit-row').classList.toggle('hidden', state.type !== 'code');
  if (!['code', 'reason'].includes(state.type)) { state.architecture = false; $('#f-architecture').checked = false; }
  if (!['chat', 'code', 'reason'].includes(state.type)) { state.bulk = false; $('#f-bulk').checked = false; }
  if (state.type !== 'code') { state.smallEdit = false; $('#f-small-edit').checked = false; }
}
$$('#type-row .chip').forEach((c) => c.addEventListener('click', () => {
  $$('#type-row .chip').forEach((x) => x.classList.remove('selected'));
  c.classList.add('selected');
  state.type = c.dataset.type;
  $('#lang-row').classList.toggle('hidden', state.type !== 'translate');
  $('#voice-row').classList.toggle('hidden', state.type !== 'voice');
  renderShapeRows();
  if (state.type === 'image' && !$('#f-prompt').value.trim()) $('#f-prompt').value = 'A cozy coffee shop at sunrise, warm light, photorealistic.';
  if (state.type === 'code' && !$('#f-prompt').value.trim()) $('#f-prompt').value = 'Write a function that reverses a string in Python.';
}));
$('#f-architecture').addEventListener('change', (e) => { state.architecture = e.target.checked; if (state.step === 2) renderRoute(); });
$('#f-bulk').addEventListener('change', (e) => { state.bulk = e.target.checked; if (state.step === 2) renderRoute(); });
$('#f-small-edit').addEventListener('change', (e) => { state.smallEdit = e.target.checked; if (state.step === 2) renderRoute(); });
$$('#prefer-row .chip').forEach((c) => c.addEventListener('click', () => {
  $$('#prefer-row .chip').forEach((x) => x.classList.remove('selected'));
  c.classList.add('selected');
  state.prefer = c.dataset.prefer;
}));
$('#f-allow-paid').addEventListener('change', (e) => { state.allowPaid = e.target.checked; });
// The voice-job picker was dead in v1 (STT worked, TTS unreachable):
// nothing ever read its value, so state.voiceNeed stayed 'stt' and the
// route never reached a TTS model. Now the picker drives the route —
// choosing TTS routes to Google Cloud TTS (cheap path) with Orpheus as
// the alternate, and the Run step offers it via callVoice().
$('#f-voice-need').addEventListener('change', (e) => {
  state.voiceNeed = e.target.value;
  if (state.step === 2) renderRoute();
});
$('#btn-sample').addEventListener('click', () => { $('#sample-text').classList.remove('hidden'); });

// ---------- step 2: route ----------
function currentTask() {
  const task = {
    type: state.type,
    prompt: $('#f-prompt').value.trim(),
    targetLanguage: state.type === 'translate' ? $('#f-lang').value : undefined,
    needs: state.type === 'voice' ? state.voiceNeed : undefined,
  };
  // Task-shape flags ride only when set — a plain task routes exactly
  // as before, with no specialist bonus in play.
  if (state.architecture) task.architecture = true;
  if (state.bulk) task.bulk = true;
  if (state.smallEdit) task.smallEdit = true;
  return task;
}

function computeRoute() {
  const task = currentTask();
  const opts = { allowPaid: state.allowPaid, health: state.health, prefer: state.prefer, usage: getUsageMap(usageStore) };
  if (state.override) {
    // routeModel() re-derives ALL FOUR reasons from the forced pick, so
    // the uptime/cost/quality/type lines name the model actually picked,
    // never the router's original pick (v1 bug: the spread kept the old
    // reasons and only the type line was rewritten).
    const over = routeModel(state.override, task, opts);
    if (over) return over;
    // Forced model no longer eligible (e.g. its provider went down) —
    // drop the override and fall back to the router's pick.
    state.override = null;
  }
  return route(task, opts);
}

function renderRoute() {
  const r = computeRoute();
  state.current = r;
  const m = r.model ? getModel(r.model) : null;
  $('#route-model').textContent = m ? m.label : 'No route available';
  $('#route-provider').textContent = m ? `${m.provider}${m.paid ? ' · paid — opt-in' : ' · free tier'}` : '';
  $('#route-cost').textContent = r.costEstimate.note;
  $('#route-latency').textContent = r.latencyEstimate.note;
  $('#route-quality').textContent = r.qualityTier;
  const labels = { uptime: 'Uptime', cost: 'Cost', quality: 'Quality', type: 'Type of work' };
  $('#route-reasons').innerHTML = Object.entries(r.reasons).map(([k, v]) =>
    `<div class="reason"><b>${labels[k]}</b>${v}</div>`).join('');
  $('#route-receipt').textContent = r.receipt;
  $('#route-chain').textContent = r.fallbackChain.length
    ? `Fallback chain: ${r.fallbackChain.map((id) => getModel(id)?.label || id).join(' → ')}`
    : '';
  // Alternates
  const alts = r.fallbackChain.slice(1, 4);
  $('#alternates').innerHTML = alts.length ? alts.map((id) => {
    const am = getModel(id);
    const c = estimateCost(am, currentTask());
    return `<div class="alt"><span>${am.label} ${am.paid ? '<span class="badge-paid">paid — opt-in</span>' : ''}<br><span class="muted small">${am.note}</span></span><span class="alt-cost">${c.note}</span><button class="btn mini" data-override="${id}">Use this</button></div>`;
  }).join('') : '<p class="muted small">No alternates — this is the only model that fits.</p>';
  $$('#alternates [data-override]').forEach((b) => b.addEventListener('click', () => {
    state.override = b.dataset.override;
    renderRoute();
    renderRun();
  }));
  renderPriceTable();
}

function renderPriceTable() {
  const rows = [
    ['Gemini 2.5 Flash-Lite', '$0.10 in / $0.40 out per 1M tokens'],
    ['Groq gpt-oss-120b', '$0.15 / $0.60 per 1M tokens'],
    ['Gemini 3.8 Flash', '$0.75 / $3.75 per 1M tokens thru Dec 31, 2026 — $1.50 / $7.50 from Jan 1, 2027'],
    ['Nemotron 3 Ultra', '$0 — NVIDIA free trial (10,000 requests/day)'],
    ['Tinsel Alpha', '$0 in/out — stealth preview, no announced end date'],
    ['OpenRouter free models', '$0 per token'],
    ['Mistral free tier', '$0 in free allowance'],
    ['FLUX.1 schnell', '$0.003 / image (bulk / free default)'],
    ['Gemini 2.5 Flash Image / Nano Banana', '$0.039 / image — retires Mar 15, 2027'],
    ['Nano Banana 2 Lite (successor)', '$0.034 / image'],
    ['Groq Whisper (STT)', '$0.111 / hour of audio'],
    ['Google Cloud TTS Standard', '$4 / 1M chars — first 4M free / month'],
    ['Groq Orpheus (TTS)', '$22 / 1M chars'],
  ];
  $('#price-table').innerHTML = rows.map(([a, b]) => `<div class="prow"><span>${a}</span><span>${b}</span></div>`).join('')
    + '<p class="muted small">Prices verified Dec 4, 2026; Gemini 3.8 Flash, Nemotron 3 Ultra and Tinsel Alpha verified Dec 5, 2026. Paid models (GPT-5, Claude, Gemini Pro, GPT Image 1, ElevenLabs) are opt-in only and never route by default.</p>';
  renderUsageTable();
}

// Free-tier limits + demo usage, one row per model that carries
// freeLimits. Remaining allowance is live (it moves when runs are
// recorded); "+1 use" lets you drive a cap to its edge in the demo
// without running 20 real calls, and Reset clears the demo counters.
function renderUsageTable() {
  const rows = usageRows(usageStore);
  $('#usage-table').innerHTML = rows.map((r) => {
    const remaining = r.limit == null
      ? 'no published daily limit'
      : r.remaining > 0 ? `${r.remaining.toLocaleString()} of ${r.limit.toLocaleString()} left today` : `0 left today — cap reached (resets ${r.reset})`;
    const caveats = r.caveats.length ? `<br><span class="muted small">${r.caveats.map(esc).join('<br>')}</span>` : '';
    const add = r.limit == null ? '' : `<button class="btn mini" data-add-use="${esc(r.id)}" title="Simulate one more use of this model">+1 use</button>`;
    return `<div class="prow usage-row"><span><b>${esc(r.label)}</b><br><span class="muted small">${esc(r.limitText || '')}</span>${caveats}</span><span>${remaining} ${add}</span></div>`;
  }).join('');
  $$('#usage-table [data-add-use]').forEach((b) => b.addEventListener('click', () => {
    recordUse(usageStore, b.dataset.addUse);
    renderUsageTable();
    if (state.step === 2) renderRoute();
  }));
}
$('#btn-reset-usage').addEventListener('click', () => {
  resetUsage(usageStore);
  renderUsageTable();
  if (state.step === 2) renderRoute();
});

// ---------- step 3: run ----------
function renderRun() {
  const r = state.current || computeRoute();
  const m = r.model ? getModel(r.model) : null;
  $('#run-model').textContent = m ? `${m.label} (${m.provider})` : 'No route available';
  const key = m ? getKey(m.provider) : '';
  $('#run-note').textContent = m
    ? (key ? `Key stored for ${m.provider} — a real call will run.` : `No key for ${m.provider} yet — add one in Keys, or run a simulation. The route above works with no key.`)
    : '';
  $('#btn-run').disabled = !m;
  $('#btn-simulate').disabled = !m;
  $('#run-result').classList.add('hidden');
  $('#run-measured').classList.add('hidden');
  $('#run-fallback').classList.add('hidden');
  $('#run-status').textContent = '';
  // Compare selects: models that can do this task type.
  const cands = MODELS.filter((x) => x.kinds.includes(state.type) && (!state.allowPaid ? !x.paid : true));
  const opts = cands.map((x) => `<option value="${x.id}">${x.label}${x.paid ? ' (paid)' : ''}</option>`).join('');
  $('#cmp-a').innerHTML = opts;
  $('#cmp-b').innerHTML = opts;
  if (cands[1]) $('#cmp-b').value = cands[1].id;
  renderHistory();
}

// ---------- jobs: the one shared record ----------
// Every run — a single call (runTask) or a workflow (runWorkflow) —
// is a job in the same store (jobs.js), with the same entry shape.
// The Step-3 History panel is the single-kind slice of that record;
// the Jobs view shows all of it.
function logJob(log) {
  const entry = addJob(localStorage, log, LS_JOBS);
  renderHistory();
  if (mode === 'jobs') renderJobs();
  return entry;
}
function singleJobs() {
  return readJobs(localStorage, LS_JOBS).filter((j) => j.kind === 'single');
}
function renderHistory() {
  const h = singleJobs();
  $('#history-list').innerHTML = h.length ? h.map((x) => {
    const typeLabel = x.log.task?.type || x.log.steps?.[0]?.label || x.name;
    const modelLabels = x.models.map((m) => getModel(m)?.label || m).join(', ');
    return `<div class="hist"><span>${esc(typeLabel)} → ${esc(modelLabels)}${x.fallbacks ? ' (fallback)' : ''}${x.simulated ? ' · simulated' : ''}</span><span>$${x.costUsd.toFixed(5)} · ${x.latencyMs}ms</span></div>`;
  }).join('')
    : '<p class="muted small">No runs yet. Routes you run show up here with cost and latency.</p>';
}
// Clear here removes single-kind jobs from the shared record — the
// workflow jobs stay, and the Jobs view still lists them.
$('#btn-clear-history').addEventListener('click', () => { clearJobs(localStorage, 'single', LS_JOBS); renderHistory(); if (mode === 'jobs') renderJobs(); });
// Start over restores the exact fresh-load state: the Translate chip
// selected (the HTML default since the Dec 5 boot-chip fix — chip and
// boot state agree: state.type is 'translate' and the sample prompt IS
// a translate prompt), the original sample prompt, Step 1, no override,
// prefer Best, paid opt-in off. After Start over, tapping Next gives
// the same route a fresh load gives (translate → Groq gpt-oss-120b).
function resetToInitial() {
  state.type = 'translate';
  state.prompt = INITIAL_PROMPT;
  state.lang = 'Spanish';
  state.voiceNeed = 'stt';
  state.prefer = 'best';
  state.allowPaid = false;
  state.architecture = false;
  state.bulk = false;
  state.smallEdit = false;
  state.override = null;
  state.current = null;
  $('#f-prompt').value = INITIAL_PROMPT;
  $('#f-lang').value = 'Spanish';
  $('#f-voice-need').value = 'stt';
  $('#f-allow-paid').checked = false;
  $('#f-architecture').checked = false;
  $('#f-bulk').checked = false;
  $('#f-small-edit').checked = false;
  renderShapeRows();
  $$('#type-row .chip').forEach((x) => x.classList.toggle('selected', x.dataset.type === 'translate'));
  $$('#prefer-row .chip').forEach((x) => x.classList.toggle('selected', x.dataset.prefer === 'best'));
  $('#lang-row').classList.remove('hidden');
  $('#voice-row').classList.add('hidden');
  $('#sample-text').classList.add('hidden');
  gotoStep(1);
}
$('#btn-start-over').addEventListener('click', resetToInitial);

// --- real provider calls (direct browser fetch, BYOK) ---
async function callModel(model, task, key) {
  const prompt = task.prompt || '';
  const base = { 'Content-Type': 'application/json' };
  if (model.provider === 'gemini') {
    const isImage = task.type === 'image';
    const body = { contents: [{ parts: [{ text: prompt }] }] };
    if (isImage) body.generationConfig = { responseModalities: ['TEXT', 'IMAGE'] };
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model.id}:generateContent?key=${encodeURIComponent(key)}`, { method: 'POST', headers: base, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`Gemini ${r.status}`);
    const j = await r.json();
    const parts = j?.candidates?.[0]?.content?.parts || [];
    const img = parts.find((p) => p.inlineData);
    if (img) return { kind: 'image', dataUrl: `data:${img.inlineData.mimeType};base64,${img.inlineData.data}`, text: parts.find((p) => p.text)?.text || '' };
    const text = parts.map((p) => p.text || '').join('');
    if (!text) throw new Error('Gemini returned no text');
    return { kind: 'text', text };
  }
  // OpenAI-compatible: Groq, OpenRouter, Mistral, NVIDIA
  const urls = {
    groq: 'https://api.groq.com/openai/v1/chat/completions',
    openrouter: 'https://openrouter.ai/api/v1/chat/completions',
    mistral: 'https://api.mistral.ai/v1/chat/completions',
    nvidia: 'https://integrate.api.nvidia.com/v1/chat/completions',
  };
  const url = urls[model.provider];
  if (!url) throw new Error(`${model.provider} has no direct browser call wired yet`);
  const r = await fetch(url, {
    method: 'POST',
    headers: { ...base, Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: model.id, messages: [{ role: 'user', content: prompt }] }),
  });
  if (!r.ok) throw new Error(`${model.provider} ${r.status}`);
  const j = await r.json();
  const text = j?.choices?.[0]?.message?.content || '';
  if (!text) throw new Error(`${model.provider} returned no text`);
  return { kind: 'text', text };
}

async function callVoice(model, task, key) {
  if (model.voiceKind === 'stt') {
    // Push-to-talk recording, then Groq Whisper.
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const rec = new MediaRecorder(stream);
    const chunks = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise((resolve) => { rec.onstop = resolve; });
    rec.start();
    $('#run-status').textContent = 'Recording… tap Run again to stop.';
    await new Promise((resolve) => { $('#btn-run').onclick = resolve; });
    rec.stop(); stream.getTracks().forEach((t) => t.stop());
    await done;
    const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
    const fd = new FormData();
    fd.append('file', blob, 'voice.webm');
    fd.append('model', model.id);
    const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: fd });
    if (!r.ok) throw new Error(`Groq Whisper ${r.status}`);
    const j = await r.json();
    return { kind: 'text', text: j.text || '(no speech detected)' };
  }
  // TTS: Groq Orpheus
  if (model.provider === 'groq') {
    const r = await fetch('https://api.groq.com/openai/v1/audio/speech', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: 'canopylabs/orpheus-v1-english', input: task.prompt || 'Hello', voice: 'autumn', response_format: 'wav' }),
    });
    if (!r.ok) throw new Error(`Groq TTS ${r.status}`);
    const blob = await r.blob();
    return { kind: 'audio', url: URL.createObjectURL(blob) };
  }
  // Google Cloud TTS (Standard voice)
  const r = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(key)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input: { text: task.prompt || 'Hello' }, voice: { languageCode: 'en-US', name: 'en-US-Standard-A' }, audioConfig: { audioEncoding: 'MP3' } }),
  });
  if (!r.ok) throw new Error(`Google TTS ${r.status}`);
  const j = await r.json();
  return { kind: 'audio', url: `data:audio/mp3;base64,${j.audioContent}` };
}

// ---------- single call: ONE execution engine ----------
// A single call is a one-step workflow through runTask() — the same
// executor as runWorkflow(), so the route, fallback chain, measured
// cost/latency and run-log shape are identical for a single call and a
// chain. The live mic (STT) still belongs here: the real executor
// records from this step; a workflow executor that cannot record must
// throw a plain-words error instead (see workflowRealExecutor).
let singleRunning = false;

function singleRunOpts() {
  // Recompute at run time so the run uses exactly the route Step 2
  // shows, including the user's override pick.
  const r = computeRoute();
  state.current = r;
  return { health: state.health, allowPaid: state.allowPaid, prefer: state.prefer, usage: getUsageMap(usageStore), routeOverride: r };
}

async function realSingleExecutor({ model, task }) {
  const key = getKey(model.provider);
  if (!key) throw new Error(`No key stored for ${model.provider} — add one in Keys.`);
  return model.voiceKind ? await callVoice(model, task, key) : await callModel(model, task, key);
}

async function simulatedSingleExecutor({ model, task }) {
  // Same canned replies the old simulated path showed — only the
  // engine changed, not what the user sees.
  const canned = {
    chat: `Simulated reply from ${model.label}: "${task.prompt}" — noted. (Simulated: no key, no real call.)`,
    code: `Simulated code from ${model.label}:\n\ndef reverse_string(s):\n    return s[::-1]\n\n# Simulated — no key, no real call.`,
    translate: `Simulated translation from ${model.label}: "${task.prompt}" → [${task.targetLanguage || 'target language'}] (Simulated — no key, no real call.)`,
    summarise: `Simulated summary from ${model.label}: the key points of "${String(task.prompt || '').slice(0, 60)}…" in one line. (Simulated.)`,
    reason: `Simulated reasoning from ${model.label}: step 1 — restate the problem; step 2 — weigh the options; step 3 — pick the best. (Simulated.)`,
    image: `Simulated image from ${model.label}: a picture of "${task.prompt}" would appear here. Add a key for a real image.`,
    voice: `Simulated voice from ${model.label}: "${task.prompt}" (Simulated — no key, no real call.)`,
  };
  await new Promise((res) => setTimeout(res, Math.min(1200, estimateLatency(model, task).ms)));
  return { kind: 'text', text: canned[task.type] || canned.chat };
}

// Demo usage accounting: a completed run records one use of the
// model that ran it (each parallel leg counts separately). Simulated
// runs count — the demo's allowance IS the demo, so a cap has to bite
// in the demo too. Reopening a stored job records nothing (record
// stays false there). The usage table re-renders so the remaining
// allowance moves live.
function recordRunUsage(log) {
  for (const s of log.steps || []) {
    if (s.status === 'completed' && s.model) recordUse(usageStore, s.model);
    for (const leg of s.legs || []) {
      if (leg.status === 'completed' && leg.model) recordUse(usageStore, leg.model);
    }
  }
  renderUsageTable();
}

// Render a single-call result from its run log (the same log shape a
// workflow returns). record=false when re-opening a stored job — the
// run is already in the Jobs record and must not be logged twice.
function renderSingleResultFromLog(log, { record = true } = {}) {
  const s = log.steps?.[0];
  const model = s?.model ? getModel(s.model) : null;
  const el = $('#run-result');
  const mEl = $('#run-measured');
  const fEl = $('#run-fallback');
  el.classList.remove('hidden');
  if (log.status === 'completed' && model && s) {
    if (s.outputKind === 'image' && s.dataUrl) {
      el.innerHTML = `<img src="${esc(s.dataUrl)}" alt="Generated image">${s.output ? `<p>${esc(s.output)}</p>` : ''}`;
    } else if (s.outputKind === 'audio' && s.audioUrl) {
      el.innerHTML = `<audio controls autoplay src="${esc(s.audioUrl)}"></audio><p class="muted small">Audio played back from ${esc(model.label)}.</p>`;
    } else {
      el.textContent = s.output || '';
    }
    mEl.classList.remove('hidden');
    mEl.innerHTML = `<span>${log.simulated ? 'Simulated' : 'Measured'} latency: <b>${s.latencyMs}ms</b></span><span>Cost: <b>$${Number(s.costUsd || 0).toFixed(5)}</b></span><span>Model: <b>${esc(model.label)}</b></span>`;
    if (s.fallback?.note) { fEl.classList.remove('hidden'); fEl.textContent = s.fallback.note; }
    else fEl.classList.add('hidden');
    $('#run-status').textContent = '';
  } else {
    el.textContent = `${s?.note || 'Every model in the chain failed.'} Add a key in Keys, or try a simulated run — the router pick itself is still valid.`;
    mEl.classList.add('hidden');
    fEl.classList.add('hidden');
    $('#run-status').textContent = '';
  }
  if (record) {
    logJob(log);
    // A completed run uses the model that ran it — demo allowance.
    if (log.status === 'completed') recordRunUsage(log);
  }
}

async function runSingleReal() {
  if (singleRunning) return;
  const opts = singleRunOpts();
  if (!opts.routeOverride.model) { $('#run-status').textContent = 'No route to run.'; return; }
  const task = currentTask();
  singleRunning = true;
  $('#run-status').textContent = `Calling ${getModel(opts.routeOverride.model).label}…`;
  try {
    const log = await runTask(task, {
      ...opts, simulate: false, executor: realSingleExecutor,
      onAttempt: ({ model, error }) => { $('#run-status').textContent = `${model.label} failed (${error.message}) — trying the next model…`; },
    });
    renderSingleResultFromLog(log);
  } finally {
    singleRunning = false;
  }
}

async function runSingleSimulated() {
  if (singleRunning) return;
  const opts = singleRunOpts();
  if (!opts.routeOverride.model) return;
  const task = currentTask();
  singleRunning = true;
  $('#run-status').textContent = `Simulating ${getModel(opts.routeOverride.model).label}…`;
  try {
    const log = await runTask(task, { ...opts, simulate: true, executor: simulatedSingleExecutor });
    renderSingleResultFromLog(log);
  } finally {
    singleRunning = false;
  }
}

$('#btn-run').addEventListener('click', runSingleReal);
$('#btn-simulate').addEventListener('click', runSingleSimulated);

$('#btn-compare').addEventListener('click', async () => {
  const a = getModel($('#cmp-a').value), b = getModel($('#cmp-b').value);
  const task = currentTask();
  const out = $('#compare-out');
  out.classList.add('two');
  const cell = (m) => {
    const c = estimateCost(m, task), l = estimateLatency(m, task);
    const limit = freeLimitText(m);
    const caveats = (m.caveats || []).map((x) => `<br>${esc(x)}`).join('');
    return `<div class="cmp-cell"><b>${m.label}</b>Quality ${m.quality[state.type]}/5 for ${state.type} · ${c.note} · ~${l.ms}ms${limit ? `<br><span class="muted small">Free limit: ${esc(limit)}</span>` : ''}${caveats}\n(Simulated comparison — add keys to run both for real.)</div>`;
  };
  out.innerHTML = cell(a) + cell(b);
});

// ---------- keys sheet ----------
function renderKeyFields() {
  const keys = getKeys();
  $('#key-fields').innerHTML = KEY_PROVIDERS.map((p) => `
    <div class="key-row"><label for="key-${p.id}">${p.label} <span class="muted">(${p.hint})</span></label>
    <div class="key-input"><input type="password" id="key-${p.id}" data-provider="${p.id}" placeholder="Paste key — stored only in this browser" value="${keys[p.id] ? '••••••••' : ''}" autocomplete="off">
    <button class="btn mini" data-clear-key="${p.id}">Clear</button></div>
    <div class="key-state">${keys[p.id] ? '✓ stored in this browser' : 'not stored'}</div></div>`).join('');
  $$('#key-fields input').forEach((inp) => inp.addEventListener('change', () => {
    if (inp.value && inp.value !== '••••••••') { setKey(inp.dataset.provider, inp.value.trim()); renderKeyFields(); renderRun(); }
  }));
  $$('#key-fields [data-clear-key]').forEach((b) => b.addEventListener('click', () => {
    setKey(b.dataset.clearKey, ''); renderKeyFields(); renderRun();
  }));
}
$('#btn-keys').addEventListener('click', () => { renderKeyFields(); $('#keys-sheet').classList.remove('hidden'); });
$('#btn-close-keys').addEventListener('click', () => $('#keys-sheet').classList.add('hidden'));
$('#btn-clear-keys').addEventListener('click', () => { saveJSON(LS_KEYS, {}); renderKeyFields(); renderRun(); });
$('#btn-health').addEventListener('click', async () => {
  localStorage.removeItem(LS_HEALTH);
  $('#health-dots').textContent = 'Checking…';
  await refreshHealth();
});

// ---------- workflows mode ----------
// Orchestration is opt-in and touches nothing in the 3-step flow:
// each workflow step is routed independently through route(), previewed
// before the run, then executed simulated (no key) or for real (BYOK).
const wfState = { templateId: 'translate-doc', customSteps: [], lastLog: null, running: false };

function setMode(m) {
  mode = m;
  $('#mode-route').classList.toggle('selected', m === 'route');
  $('#mode-workflows').classList.toggle('selected', m === 'workflows');
  $('#mode-jobs').classList.toggle('selected', m === 'jobs');
  $('#mode-scenarios').classList.toggle('selected', m === 'scenarios');
  $('#steps').classList.toggle('hidden', m !== 'route');
  $('.stepper').classList.toggle('hidden', m !== 'route');
  $('#workflows').classList.toggle('hidden', m !== 'workflows');
  $('#jobs').classList.toggle('hidden', m !== 'jobs');
  $('#scenarios').classList.toggle('hidden', m !== 'scenarios');
  window.scrollTo({ top: 0 });
  if (m === 'workflows') renderWorkflowPreview();
  if (m === 'jobs') renderJobs();
}
$('#mode-route').addEventListener('click', () => setMode('route'));
$('#mode-workflows').addEventListener('click', () => setMode('workflows'));
$('#mode-jobs').addEventListener('click', () => setMode('jobs'));
$('#mode-scenarios').addEventListener('click', () => setMode('scenarios'));

function currentWorkflowDef() {
  if (wfState.templateId === 'custom') {
    // An empty chain has no steps to route. Return the empty custom
    // template instead of buildCustomChain (which throws on empty), so
    // the preview shows its honest empty state and never the previous
    // template's steps.
    if (wfState.customSteps.length === 0) return getTemplate('custom');
    return buildCustomChain(wfState.customSteps, { targetLanguage: $('#wf-lang').value });
  }
  return getTemplate(wfState.templateId);
}
function workflowOpts() {
  return {
    input: $('#wf-input').value.trim() || undefined,
    health: state.health, allowPaid: state.allowPaid, prefer: state.prefer,
    usage: getUsageMap(usageStore),
    targetLanguage: $('#wf-lang').value,
  };
}
function selectWorkflow(id) {
  wfState.templateId = id;
  // A new template starts clean: the previous run's results belong to
  // the old template and must not linger under the new preview.
  wfState.lastLog = null;
  $('#wf-results').innerHTML = '';
  $('#wf-totals').classList.add('hidden');
  $('#wf-totals').innerHTML = '';
  const pre = $('#wf-log');
  pre.classList.add('hidden');
  pre.textContent = '';
  $('#btn-wf-export').disabled = true;
  $('#btn-wf-copy').disabled = true;
  $('#wf-status').textContent = '';
  renderWorkflowTemplates();
  const def = currentWorkflowDef();
  $('#wf-input').value = def.inputDefault || '';
  renderWorkflowPreview();
}
function renderWorkflowTemplates() {
  $('#wf-templates').innerHTML = WORKFLOW_TEMPLATES.map((t) =>
    `<button class="chip${t.id === wfState.templateId ? ' selected' : ''}" data-wf="${t.id}">${esc(t.name)}</button>`).join('');
  $$('#wf-templates .chip').forEach((c) => c.addEventListener('click', () => selectWorkflow(c.dataset.wf)));
}
function wfStepRow(s) {
  if (s.mode === 'branch') {
    return `<div class="wf-step"><div class="wf-step-head"><b>${esc(s.label)}</b><span class="wf-badge">branch</span></div><div class="wf-step-meta">${esc(s.note)}</div></div>`;
  }
  if (s.mode === 'parallel') {
    const legs = s.legs.map((l) => {
      const lm = l.model ? getModel(l.model) : null;
      return `<div class="wf-step-meta">• ${esc(l.label)} → <b>${lm ? esc(lm.label) : 'No route'}</b> — ${esc(l.costEstimate.note)}</div>`;
    }).join('');
    return `<div class="wf-step"><div class="wf-step-head"><b>${esc(s.label)}</b><span class="wf-badge">parallel ×${s.legs.length}</span></div>${legs}<div class="wf-step-why">${esc(s.note)}</div></div>`;
  }
  const m = s.model ? getModel(s.model) : null;
  return `<div class="wf-step"><div class="wf-step-head"><b>${esc(s.label)}</b><span class="wf-step-model">${m ? esc(m.label) : 'No route'}</span></div><div class="wf-step-meta">${esc(s.type)} · ${esc(s.costEstimate.note)} · ${esc(s.latencyEstimate.note)} · quality ${esc(s.qualityTier)}</div><div class="wf-step-why">${esc(s.reasons?.quality || '')}</div></div>`;
}
function renderWorkflowPreview() {
  const def = currentWorkflowDef();
  $('#wf-blurb').textContent = def.blurb;
  $('#wf-input-label').textContent = def.inputLabel || 'Input';
  $('#wf-input').placeholder = def.inputPlaceholder || '';
  const hasTranslate = def.steps.some((s) => s.type === 'translate'
    || (s.mode === 'parallel' && (s.legs || []).some((l) => l.type === 'translate')));
  $('#wf-lang-row').classList.toggle('hidden', !hasTranslate);
  const preview = previewWorkflow(def, workflowOpts());
  $('#wf-steps').innerHTML = preview.steps.length ? preview.steps.map(wfStepRow).join('')
    : '<p class="muted small">No steps yet — add steps in the custom chain below, then tap "Use this chain".</p>';
}
$('#wf-input').addEventListener('change', () => { if (mode === 'workflows') renderWorkflowPreview(); });
$('#wf-lang').addEventListener('change', () => { if (mode === 'workflows') renderWorkflowPreview(); });

// Real execution for a workflow step: the same BYOK paths as the
// single-route Run step. STT cannot run here — it needs a live mic
// recording, which belongs to the Single-route Run step; the error says
// so plainly and the workflow stops at that step instead of failing
// silently or burning the rest of the chain.
async function workflowRealExecutor({ model, task }) {
  const key = getKey(model.provider);
  if (!key) throw new Error(`No key stored for ${model.provider} — add one in Keys.`);
  if (model.voiceKind === 'stt') throw new Error('Speech-to-text needs a live mic recording — run STT from Single route → Run instead.');
  return model.voiceKind ? await callVoice(model, task, key) : await callModel(model, task, key);
}
function defHasStt(def) {
  return (def.steps || []).some((s) => (s.type === 'voice' && (s.needs || 'stt') === 'stt')
    || (s.mode === 'parallel' && (s.legs || []).some((l) => l.type === 'voice' && (l.needs || 'stt') === 'stt')));
}

async function runWorkflowUI(real) {
  if (wfState.running) return;
  const def = currentWorkflowDef();
  if (!def.steps.length) { $('#wf-status').textContent = 'Add steps to the chain first — a custom chain needs at least one step.'; return; }
  const input = $('#wf-input').value.trim();
  if (!input) { $('#wf-status').textContent = 'Add some input first — the first step needs something to work on.'; return; }
  if (real) {
    if (!Object.keys(getKeys()).length) { $('#wf-status').textContent = 'No keys stored — add one in Keys first, or run a simulation.'; return; }
    if (defHasStt(def)) $('#wf-status').textContent = 'Note: this chain has a speech-to-text step — workflows cannot record a mic, so a real run will stop there. Record STT from Single route → Run instead.';
  }
  wfState.running = true;
  $('#wf-status').textContent = real ? 'Running for real…' : 'Running (simulated)…';
  $('#wf-results').innerHTML = '';
  $('#wf-totals').classList.add('hidden');
  const log = await runWorkflow(def, {
    input, health: state.health, allowPaid: state.allowPaid, prefer: state.prefer,
    usage: getUsageMap(usageStore),
    targetLanguage: $('#wf-lang').value, simulate: !real,
    executor: real ? workflowRealExecutor : undefined,
    onStep: (rec) => { $('#wf-status').textContent = `${real ? 'Running for real' : 'Running (simulated)'} — ${rec.label}: ${rec.status}…`; },
  });
  wfState.running = false;
  wfState.lastLog = log;
  logJob(log); // every workflow run is a job in the shared record, same as a single call
  if (log.status === 'completed') recordRunUsage(log);
  renderWorkflowResults(log);
  $('#wf-status').textContent = log.status === 'completed'
    ? `${real ? 'Done — real run' : 'Done — simulated run'}: ${log.totals.stepsRun} steps, $${log.totals.costUsd.toFixed(5)}, ${log.totals.latencyMs}ms.`
    : `Stopped: ${(log.steps.find((s) => s.status === 'failed') || {}).note || 'a step failed'}`;
}
$('#btn-wf-run-sim').addEventListener('click', () => runWorkflowUI(false));
$('#btn-wf-run-real').addEventListener('click', () => runWorkflowUI(true));

function renderWorkflowResults(log) {
  $('#wf-results').innerHTML = log.steps.map((s) => {
    const badge = s.status === 'completed'
      ? (log.simulated ? '<span class="wf-badge sim">simulated</span>' : '<span class="wf-badge">real</span>')
      : s.status === 'skipped' ? '<span class="wf-badge skip">skipped</span>'
      : s.status === 'branched' ? '<span class="wf-badge">branch</span>'
      : '<span class="wf-badge fail">failed</span>';
    const head = `<div class="wf-step-head"><b>${esc(s.label)}</b><span>${badge}</span></div>`;
    let meta = '';
    if (s.model) {
      const m = getModel(s.model);
      meta = `<div class="wf-step-meta">${m ? esc(m.label) : esc(s.model)}${s.provider ? ` (${esc(s.provider)})` : ''} · $${Number(s.costUsd || 0).toFixed(5)} · ${s.latencyMs || 0}ms</div>`;
    }
    if (s.mode === 'parallel' && s.legs) {
      meta += s.legs.map((l) => `<div class="wf-step-meta">• ${esc(l.label)} → ${l.model ? esc(getModel(l.model).label) : 'no model'} — ${l.status} · $${Number(l.costUsd || 0).toFixed(5)} · ${l.latencyMs || 0}ms</div>`).join('');
    }
    if (s.fallback?.note) meta += `<div class="wf-step-why">${esc(s.fallback.note)}</div>`;
    if (s.note) meta += `<div class="wf-step-why">${esc(s.note)}</div>`;
    let out = '';
    if (s.output) {
      out = `<div class="wf-step-out">${s.dataUrl ? `<img src="${esc(s.dataUrl)}" alt="Generated image">` : ''}${s.audioUrl ? `<audio controls src="${esc(s.audioUrl)}"></audio>` : ''}${esc(s.output)}</div>`;
    }
    return `<div class="wf-step${s.status === 'failed' ? ' failed' : ''}${s.status === 'skipped' ? ' skipped' : ''}">${head}${meta}${out}</div>`;
  }).join('');
  const t = $('#wf-totals');
  t.classList.remove('hidden');
  t.innerHTML = `<span>Total cost: <b>$${log.totals.costUsd.toFixed(5)}</b></span><span>Total latency: <b>${log.totals.latencyMs}ms</b></span><span>Steps: <b>${log.totals.stepsRun} run, ${log.totals.stepsSkipped} skipped</b></span><span>Fallbacks: <b>${log.totals.fallbacks}</b></span><span>${log.simulated ? 'Simulated' : 'Real (BYOK)'}</span>`;
  const pre = $('#wf-log');
  pre.classList.remove('hidden');
  pre.textContent = exportLogJSON(log);
  $('#btn-wf-export').disabled = false;
  $('#btn-wf-copy').disabled = false;
}
$('#btn-wf-export').addEventListener('click', () => {
  if (!wfState.lastLog) return;
  const blob = new Blob([exportLogJSON(wfState.lastLog)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `workflow-log-${wfState.lastLog.id}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('#btn-wf-copy').addEventListener('click', async () => {
  if (!wfState.lastLog) return;
  const text = exportLogJSON(wfState.lastLog);
  try {
    await navigator.clipboard.writeText(text);
    $('#wf-status').textContent = 'Run log copied.';
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    $('#wf-status').textContent = 'Run log copied.';
  }
});

// ---------- custom chain builder ----------
function renderCustomSteps() {
  $('#wf-custom-steps').innerHTML = wfState.customSteps.length ? wfState.customSteps.map((s, i) =>
    `<div class="wf-step"><div class="wf-custom-row"><span><b>${i + 1}. ${esc(s.label)}</b> <span class="muted small">${esc(s.type)}${s.type === 'voice' ? ' · ' + (s.needs || 'stt') : ''}${s.type === 'translate' ? ' · ' + esc(s.targetLanguage || 'Spanish') : ''}</span></span><button class="btn mini" data-remove-step="${i}">Remove</button></div></div>`).join('')
    : '<p class="muted small">No steps yet — add one above.</p>';
  $$('#wf-custom-steps [data-remove-step]').forEach((b) => b.addEventListener('click', () => {
    wfState.customSteps.splice(Number(b.dataset.removeStep), 1);
    renderCustomSteps();
    if (wfState.templateId === 'custom') renderWorkflowPreview();
  }));
  $('#btn-wf-use-custom').disabled = wfState.customSteps.length === 0;
}
$('#wf-add-type').addEventListener('change', (e) => {
  $('#wf-add-need').classList.toggle('hidden', e.target.value !== 'voice');
});
$('#btn-wf-add-step').addEventListener('click', () => {
  const type = $('#wf-add-type').value;
  const step = { type, label: `${type[0].toUpperCase()}${type.slice(1)}` };
  if (type === 'voice') step.needs = $('#wf-add-need').value;
  if (type === 'translate') step.targetLanguage = $('#wf-lang').value;
  wfState.customSteps.push(step);
  renderCustomSteps();
});
$('#btn-wf-use-custom').addEventListener('click', () => selectWorkflow('custom'));

// ---------- jobs view ----------
// One list for every run — single calls and workflows together,
// newest first, each row linking back to its log/receipt.
function jobModelLabels(job) {
  return job.models.map((m) => getModel(m)?.label || m).join(', ') || 'No model';
}
function jobTime(job) {
  if (!job.startedAt) return '';
  return new Date(job.startedAt).toLocaleString();
}
function renderJobs() {
  const jobs = readJobs(localStorage, LS_JOBS);
  const t = jobTotals(jobs);
  $('#jobs-summary').textContent = jobs.length
    ? `${t.runs} run${t.runs === 1 ? '' : 's'} (${t.singles} single · ${t.workflows} workflow${t.workflows === 1 ? '' : 's'}) · $${t.costUsd.toFixed(5)} total · ${t.latencyMs}ms total · ${t.fallbacks} fallback${t.fallbacks === 1 ? '' : 's'}`
    : 'No runs yet. Run a route or a workflow and it shows up here — single calls and chains together, with cost, latency and the full log.';
  $('#jobs-list').innerHTML = jobs.map((j) => `
    <div class="job-row" data-job="${esc(j.id)}">
      <div class="job-head"><b>${esc(j.name)}</b>
        <span class="wf-badge ${j.kind === 'single' ? 'sim' : ''}">${j.kind === 'single' ? 'single' : 'workflow'}</span>
        <span class="wf-badge ${j.status === 'completed' ? '' : 'fail'}">${esc(j.status)}${j.simulated ? ' · simulated' : ' · real'}</span>
      </div>
      <div class="wf-step-meta">${esc(jobModelLabels(j))} · $${j.costUsd.toFixed(5)} · ${j.latencyMs}ms · ${j.stepsRun} step${j.stepsRun === 1 ? '' : 's'}${j.stepsSkipped ? ` · ${j.stepsSkipped} skipped` : ''}${j.fallbacks ? ` · ${j.fallbacks} fallback${j.fallbacks === 1 ? '' : 's'}` : ''}</div>
      <div class="wf-step-meta">${esc(jobTime(j))}</div>
      <div class="run-actions">
        <button class="btn mini" data-view-job="${esc(j.id)}">View log</button>
        <button class="btn mini ghost" data-reopen-job="${esc(j.id)}">Reopen</button>
      </div>
    </div>`).join('');
  $$('#jobs-list [data-view-job]').forEach((b) => b.addEventListener('click', () => showJobDetail(b.dataset.viewJob)));
  $$('#jobs-list [data-reopen-job]').forEach((b) => b.addEventListener('click', () => reopenJob(b.dataset.reopenJob)));
  $('#btn-clear-jobs').disabled = jobs.length === 0;
}
function showJobDetail(id) {
  const job = readJobs(localStorage, LS_JOBS).find((j) => j.id === id);
  const panel = $('#job-detail');
  if (!job) { panel.classList.add('hidden'); return; }
  panel.classList.remove('hidden');
  $('#job-detail-summary').innerHTML = `<b>${esc(job.name)}</b> — ${esc(job.status)}${job.simulated ? ' · simulated' : ' · real'} · ${esc(jobModelLabels(job))} · $${job.costUsd.toFixed(5)} · ${job.latencyMs}ms`;
  $('#job-detail-log').textContent = exportLogJSON(job.log);
  panel.scrollIntoView({ block: 'nearest' });
}
function reopenJob(id) {
  const job = readJobs(localStorage, LS_JOBS).find((j) => j.id === id);
  if (!job) return;
  if (job.kind === 'single') {
    setMode('route');
    gotoStep(3);
    renderSingleResultFromLog(job.log, { record: false });
  } else {
    setMode('workflows');
    wfState.lastLog = job.log;
    renderWorkflowResults(job.log);
    $('#wf-status').textContent = `Reopened run ${job.id} — ${job.status}${job.simulated ? ' (simulated)' : ' (real)'}: $${job.costUsd.toFixed(5)}, ${job.latencyMs}ms.`;
  }
}
$('#btn-clear-jobs').addEventListener('click', () => {
  clearJobs(localStorage, undefined, LS_JOBS);
  $('#job-detail').classList.add('hidden');
  renderJobs();
  renderHistory();
});

// ---------- scenarios mode ----------
// One tap runs the whole routing battery (scenarios.js) in the page:
// simulated only, no keys, no spending. Running scenarios never writes
// a job, never touches keys or history — the runner is pure routing
// logic with mocked health and injected failures.
let scenariosRunning = false;
async function runScenariosUI() {
  if (scenariosRunning) return;
  scenariosRunning = true;
  const btn = $('#btn-scenarios-run');
  btn.disabled = true;
  $('#scenarios-status').textContent = `Running ${SCENARIOS.length} scenarios…`;
  $('#scenarios-summary').classList.add('hidden');
  $('#scenarios-results').innerHTML = '';
  const report = await runScenarios();
  scenariosRunning = false;
  btn.disabled = false;
  $('#scenarios-status').textContent = report.failed === 0
    ? `All ${report.passed} scenarios passed.`
    : `${report.failed} of ${report.total} scenarios failed — see below.`;
  const sum = $('#scenarios-summary');
  sum.classList.remove('hidden');
  sum.innerHTML = `<span><b>${report.passed}/${report.total} passed</b></span><span>${report.failed} failed</span>`;
  $('#scenarios-results').innerHTML = report.results.map((r) => `
    <div class="wf-step${r.pass ? '' : ' failed'}">
      <div class="wf-step-head"><b>${esc(r.id)} — ${esc(r.name)}</b>
        <span class="${r.pass ? 'scen-badge-pass' : 'scen-badge-fail'}">${r.pass ? '✓ PASS' : '✗ FAIL'}</span></div>
      <div class="wf-step-meta">${esc(r.group)} · model: ${esc(r.model || '—')} · cost: ${r.costUsd == null ? '—' : '$' + r.costUsd.toFixed(5)}${r.chain?.length ? ` · chain: ${esc(r.chain.join(' → '))}` : ''}</div>
      ${r.pass ? '' : `<div class="wf-step-out">Expected: ${esc(r.expected)}\nGot: ${esc(r.actual)}</div>`}
      ${r.detail ? `<div class="wf-step-why">${esc(r.detail)}</div>` : ''}
    </div>`).join('');
}
$('#btn-scenarios-run').addEventListener('click', runScenariosUI);

// ---------- boot ----------
$('#f-prompt').value = INITIAL_PROMPT;
state.prompt = INITIAL_PROMPT;
// One-time move of the old Step-3 history record into the shared jobs
// record — after this there is exactly one record for every run.
// A corrupt legacy record must never kill the rest of boot: the
// migration itself skips bad entries, and this guard is the backstop.
try {
  migrateLegacyHistory(localStorage, LS_HISTORY, LS_JOBS);
} catch (e) {
  console.warn('Legacy history could not be migrated — starting with an empty jobs record.', e);
}
checkVersion();
refreshHealth();
renderHistory();
renderShapeRows();
renderWorkflowTemplates();
renderCustomSteps();
