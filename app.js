/* Model Router demo app — 3-step UI over router.js.
   Keys: BYOK only, localStorage, never sent anywhere except the provider
   the user chose. No key is needed to see a route. */
import { route, routeModel, MODELS, getModel, estimateCost, estimateLatency, swipeDirection } from './router.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const HEALTH_URL = '/api/health';
const HEALTH_TTL = 5 * 60 * 1000;
const LS_KEYS = 'model-router-keys';
const LS_HEALTH = 'model-router-health';
const LS_HISTORY = 'model-router-history';

const KEY_PROVIDERS = [
  { id: 'gemini', label: 'Google Gemini', hint: 'AI Studio key' },
  { id: 'groq', label: 'Groq', hint: 'Groq console key' },
  { id: 'openrouter', label: 'OpenRouter', hint: 'OpenRouter key' },
  { id: 'mistral', label: 'Mistral', hint: 'Mistral key' },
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
  health: {}, // provider -> 'up'|'down'|'unknown'
  healthCheckedAt: null,
  current: null, // last route() result
  override: null, // model id chosen by the user
  step: 1,
};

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
  try {
    const r = await fetch(HEALTH_URL);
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
  const next = state.step + (dir === -1 ? 1 : -1);
  if (next >= 1 && next <= 3) gotoStep(next);
});
$$('[data-goto]').forEach((b) => b.addEventListener('click', () => gotoStep(Number(b.dataset.goto))));
$$('.step-dot').forEach((b) => b.addEventListener('click', () => gotoStep(Number(b.dataset.step))));

// ---------- step 1 ----------
$$('#type-row .chip').forEach((c) => c.addEventListener('click', () => {
  $$('#type-row .chip').forEach((x) => x.classList.remove('selected'));
  c.classList.add('selected');
  state.type = c.dataset.type;
  $('#lang-row').classList.toggle('hidden', state.type !== 'translate');
  $('#voice-row').classList.toggle('hidden', state.type !== 'voice');
  if (state.type === 'image' && !$('#f-prompt').value.trim()) $('#f-prompt').value = 'A cozy coffee shop at sunrise, warm light, photorealistic.';
  if (state.type === 'code' && !$('#f-prompt').value.trim()) $('#f-prompt').value = 'Write a function that reverses a string in Python.';
}));
$$('#prefer-row .chip').forEach((c) => c.addEventListener('click', () => {
  $$('#prefer-row .chip').forEach((x) => x.classList.remove('selected'));
  c.classList.add('selected');
  state.prefer = c.dataset.prefer;
}));
$('#f-allow-paid').addEventListener('change', (e) => { state.allowPaid = e.target.checked; });
$('#btn-sample').addEventListener('click', () => { $('#sample-text').classList.remove('hidden'); });

// ---------- step 2: route ----------
function currentTask() {
  return {
    type: state.type,
    prompt: $('#f-prompt').value.trim(),
    targetLanguage: state.type === 'translate' ? $('#f-lang').value : undefined,
    needs: state.type === 'voice' ? state.voiceNeed : undefined,
  };
}

function computeRoute() {
  const task = currentTask();
  const opts = { allowPaid: state.allowPaid, health: state.health, prefer: state.prefer };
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
    + '<p class="muted small">Prices verified Dec 4, 2026. Paid models (GPT-5, Claude, Gemini Pro, GPT Image 1, ElevenLabs) are opt-in only and never route by default.</p>';
}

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

function logHistory(entry) {
  const h = loadJSON(LS_HISTORY, []);
  h.unshift({ ...entry, at: new Date().toISOString() });
  saveJSON(LS_HISTORY, h.slice(0, 30));
  renderHistory();
}
function renderHistory() {
  const h = loadJSON(LS_HISTORY, []);
  $('#history-list').innerHTML = h.length ? h.map((x) =>
    `<div class="hist"><span>${x.type} → ${x.model}${x.fallback ? ' (fallback)' : ''}${x.simulated ? ' · simulated' : ''}</span><span>${x.cost} · ${x.latencyMs}ms</span></div>`).join('')
    : '<p class="muted small">No runs yet. Routes you run show up here with cost and latency.</p>';
}
$('#btn-clear-history').addEventListener('click', () => { saveJSON(LS_HISTORY, []); renderHistory(); });
// Start over restores the exact fresh-load state: the Chat chip selected
// (the HTML default), the original sample prompt, Step 1, no override,
// prefer Best, paid opt-in off. Fresh load boots with state.type
// 'translate' — the sample prompt IS a translate prompt, and the sample
// strip's "tap Next" flow routes translate → Groq — so the reset keeps
// state.type 'translate' too: after Start over, tapping Next gives the
// same route a fresh load gives. (The Chat chip vs translate state
// mismatch is a v1 quirk, faithfully reproduced here, not papered over:
// fixing the boot chip to Translate is a separate one-line decision.)
function resetToInitial() {
  state.type = 'translate';
  state.prompt = INITIAL_PROMPT;
  state.lang = 'Spanish';
  state.voiceNeed = 'stt';
  state.prefer = 'best';
  state.allowPaid = false;
  state.override = null;
  state.current = null;
  $('#f-prompt').value = INITIAL_PROMPT;
  $('#f-lang').value = 'Spanish';
  $('#f-voice-need').value = 'stt';
  $('#f-allow-paid').checked = false;
  $$('#type-row .chip').forEach((x) => x.classList.toggle('selected', x.dataset.type === 'chat'));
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
  // OpenAI-compatible: Groq, OpenRouter, Mistral
  const urls = {
    groq: 'https://api.groq.com/openai/v1/chat/completions',
    openrouter: 'https://openrouter.ai/api/v1/chat/completions',
    mistral: 'https://api.mistral.ai/v1/chat/completions',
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

function showResult(res, model, measuredMs, fallbackNote) {
  const el = $('#run-result');
  el.classList.remove('hidden');
  if (res.kind === 'image') {
    el.innerHTML = `<img src="${res.dataUrl}" alt="Generated image">${res.text ? `<p>${res.text}</p>` : ''}`;
  } else if (res.kind === 'audio') {
    el.innerHTML = `<audio controls autoplay src="${res.url}"></audio><p class="muted small">Audio played back from ${model.label}.</p>`;
  } else {
    el.textContent = res.text;
  }
  const cost = estimateCost(model, currentTask());
  const mEl = $('#run-measured');
  mEl.classList.remove('hidden');
  mEl.innerHTML = `<span>Measured latency: <b>${measuredMs}ms</b></span><span>Estimated cost: <b>${cost.note}</b></span><span>Model: <b>${model.label}</b></span>`;
  const fEl = $('#run-fallback');
  if (fallbackNote) { fEl.classList.remove('hidden'); fEl.textContent = fallbackNote; }
  else fEl.classList.add('hidden');
  logHistory({ type: state.type, model: model.label, cost: cost.note, latencyMs: measuredMs, fallback: !!fallbackNote, simulated: false });
}

// Run with automatic fallback down the chain — no dropped turn.
async function runReal() {
  const r = state.current || computeRoute();
  if (!r.model) { $('#run-status').textContent = 'No route to run.'; return; }
  const task = currentTask();
  const chain = r.fallbackChain;
  let lastError = null;
  for (let i = 0; i < chain.length; i++) {
    const model = getModel(chain[i]);
    const key = getKey(model.provider);
    if (!key) { lastError = new Error(`No key stored for ${model.provider}`); continue; }
    $('#run-status').textContent = `Calling ${model.label}…`;
    const t0 = performance.now();
    try {
      const res = model.voiceKind ? await callVoice(model, task, key) : await callModel(model, task, key);
      const ms = Math.round(performance.now() - t0);
      showResult(res, model, ms, i > 0 ? `Primary failed (${lastError?.message || 'error'}) — fell back to ${model.label} automatically. No dropped turn.` : null);
      $('#run-status').textContent = '';
      return;
    } catch (e) {
      lastError = e;
      $('#run-status').textContent = `${model.label} failed (${e.message}) — trying the next model…`;
    }
  }
  $('#run-status').textContent = '';
  const el = $('#run-result');
  el.classList.remove('hidden');
  el.textContent = `Every model in the chain failed (${lastError?.message || 'no key stored for any provider'}). Add a key in Keys, or try a simulated run — the router pick itself is still valid.`;
}

async function runSimulated() {
  const r = state.current || computeRoute();
  if (!r.model) return;
  const model = getModel(r.model);
  const task = currentTask();
  $('#run-status').textContent = `Simulating ${model.label}…`;
  const t0 = performance.now();
  await new Promise((res) => setTimeout(res, Math.min(1200, estimateLatency(model, task).ms)));
  const ms = Math.round(performance.now() - t0);
  const canned = {
    chat: `Simulated reply from ${model.label}: "${task.prompt}" — noted. (Simulated: no key, no real call.)`,
    code: `Simulated code from ${model.label}:\n\ndef reverse_string(s):\n    return s[::-1]\n\n# Simulated — no key, no real call.`,
    translate: `Simulated translation from ${model.label}: "${task.prompt}" → [${task.targetLanguage || 'target language'}] (Simulated — no key, no real call.)`,
    summarise: `Simulated summary from ${model.label}: the key points of "${task.prompt.slice(0, 60)}…" in one line. (Simulated.)`,
    reason: `Simulated reasoning from ${model.label}: step 1 — restate the problem; step 2 — weigh the options; step 3 — pick the best. (Simulated.)`,
    image: `Simulated image from ${model.label}: a picture of "${task.prompt}" would appear here. Add a key for a real image.`,
    voice: `Simulated voice from ${model.label}: "${task.prompt}" (Simulated — no key, no real call.)`,
  };
  const cost = estimateCost(model, task);
  const el = $('#run-result');
  el.classList.remove('hidden');
  el.textContent = canned[state.type] || canned.chat;
  const mEl = $('#run-measured');
  mEl.classList.remove('hidden');
  mEl.innerHTML = `<span>Simulated latency: <b>${ms}ms</b></span><span>Estimated cost: <b>${cost.note}</b></span><span>Model: <b>${model.label}</b></span>`;
  $('#run-status').textContent = '';
  logHistory({ type: state.type, model: model.label, cost: cost.note, latencyMs: ms, fallback: false, simulated: true });
}

$('#btn-run').addEventListener('click', runReal);
$('#btn-simulate').addEventListener('click', runSimulated);

$('#btn-compare').addEventListener('click', async () => {
  const a = getModel($('#cmp-a').value), b = getModel($('#cmp-b').value);
  const task = currentTask();
  const out = $('#compare-out');
  out.classList.add('two');
  const cell = (m) => {
    const c = estimateCost(m, task), l = estimateLatency(m, task);
    return `<div class="cmp-cell"><b>${m.label}</b>Quality ${m.quality[state.type]}/5 for ${state.type} · ${c.note} · ~${l.ms}ms\n(Simulated comparison — add keys to run both for real.)</div>`;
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

// ---------- boot ----------
$('#f-prompt').value = INITIAL_PROMPT;
state.prompt = INITIAL_PROMPT;
refreshHealth();
renderHistory();
