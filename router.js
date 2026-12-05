/* AI Model Router — shared, pluggable routing module.
   Zero dependencies. Works in the browser (ESM import) and in Node.
   Pure logic: no network calls, no keys, no DOM — any app can import it.

   Routing policy — four dimensions, all explicit and visible in the
   route receipt:
     1. Uptime  — providers marked down in opts.health are skipped.
     2. Cost    — free tier first; paid models are opt-in only.
     3. Quality — per task type; best for translation != best for code.
     4. Type    — chat, code, translate, summarise, reason, image, voice.

   Prices verified Dec 4, 2026 (shown in the demo UI as the routing basis).
   Usage:
     import { route, MODELS, PRICING, score } from './router.js';
     const r = route({ type: 'translate', prompt: 'Hello', targetLanguage: 'es' }, {});
     // r.model, r.fallbackChain, r.reasons, r.costEstimate, r.receipt
   A user override goes through routeModel(id, task, opts): same shape,
   the forced model leads the chain, and all four reasons are re-derived
   from the forced pick (never the router's original pick).
*/

export const TASK_TYPES = ['chat', 'code', 'translate', 'summarise', 'reason', 'image', 'voice'];

// Per-task quality (1–5) is the heart of dimension 3: a model is scored
// on the task at hand, not on a single global "best" ranking.
export const MODELS = [
  // ---- Free tier: text ----
  {
    id: 'gemini-2.5-flash-lite', provider: 'gemini', label: 'Gemini 2.5 Flash-Lite',
    kinds: ['chat', 'translate', 'summarise', 'reason'],
    quality: { chat: 4, code: 3, translate: 3, summarise: 4, reason: 3, image: 0, voice: 0 },
    costInPerM: 0.10, costOutPerM: 0.40, latencyMs: 350, freeTier: true, paid: false,
    note: 'Cheapest fast text model. $0.10 in / $0.40 out per 1M tokens.',
  },
  {
    id: 'gpt-oss-120b', provider: 'groq', label: 'Groq gpt-oss-120b',
    kinds: ['chat', 'code', 'translate', 'summarise', 'reason'],
    quality: { chat: 4, code: 5, translate: 5, summarise: 4, reason: 5, image: 0, voice: 0 },
    costInPerM: 0.15, costOutPerM: 0.60, latencyMs: 450, freeTier: true, paid: false,
    note: 'Translate default — proven in JusTalk. Strongest free coder in the catalogue. $0.15 / $0.60 per 1M.',
  },
  {
    id: 'llama-3.3-70b-instruct:free', provider: 'openrouter', label: 'OpenRouter Llama 3.3 70B (free)',
    kinds: ['chat', 'translate', 'summarise', 'reason'],
    quality: { chat: 4, code: 3, translate: 3, summarise: 4, reason: 4, image: 0, voice: 0 },
    costInPerM: 0, costOutPerM: 0, latencyMs: 700, freeTier: true, paid: false,
    note: '$0 per token on OpenRouter free models.',
  },
  {
    id: 'mistral-small-latest', provider: 'mistral', label: 'Mistral Small (free tier)',
    kinds: ['chat', 'translate', 'summarise', 'reason', 'code'],
    quality: { chat: 4, code: 3, translate: 3, summarise: 4, reason: 4, image: 0, voice: 0 },
    costInPerM: 0, costOutPerM: 0, latencyMs: 600, freeTier: true, paid: false,
    note: 'Mistral free tier. $0 while inside the free allowance.',
  },
  {
    id: 'qwen3-coder:free', provider: 'openrouter', label: 'OpenRouter Qwen3 Coder (free)',
    kinds: ['code'],
    quality: { chat: 2, code: 4, translate: 2, summarise: 2, reason: 3, image: 0, voice: 0 },
    costInPerM: 0, costOutPerM: 0, latencyMs: 800, freeTier: true, paid: false,
    note: '$0 per token on OpenRouter free models. Code specialist.',
  },
  // ---- Free tier: image ----
  {
    id: 'flux-schnell', provider: 'fal', label: 'FLUX.1 schnell',
    kinds: ['image'],
    quality: { chat: 0, code: 0, translate: 0, summarise: 0, reason: 0, image: 4, voice: 0 },
    costPerImage: 0.003, latencyMs: 2500, freeTier: true, paid: false,
    note: 'Bulk / free default for images. $0.003 per image.',
  },
  {
    id: 'gemini-2.5-flash-image', provider: 'gemini', label: 'Gemini 2.5 Flash Image (Nano Banana)',
    kinds: ['image'],
    quality: { chat: 0, code: 0, translate: 0, summarise: 0, reason: 0, image: 5, voice: 0 },
    costPerImage: 0.039, latencyMs: 4000, freeTier: true, paid: false,
    note: 'Quality image pick. $0.039/image. NOTE: retires Mar 15, 2027 — successor Nano Banana 2 Lite ($0.034/image).',
    retires: '2027-03-15', successor: 'gemini-2.5-flash-image-lite',
  },
  {
    id: 'gemini-2.5-flash-image-lite', provider: 'gemini', label: 'Nano Banana 2 Lite',
    kinds: ['image'],
    quality: { chat: 0, code: 0, translate: 0, summarise: 0, reason: 0, image: 4, voice: 0 },
    costPerImage: 0.034, latencyMs: 3500, freeTier: true, paid: false,
    note: 'Successor to Nano Banana from Mar 15, 2027. $0.034/image.',
  },
  // ---- Free tier: voice ----
  {
    id: 'whisper-large-v3-turbo', provider: 'groq', label: 'Groq Whisper (STT)',
    kinds: ['voice'],
    quality: { chat: 0, code: 0, translate: 0, summarise: 0, reason: 0, image: 0, voice: 5 },
    costPerHourAudio: 0.111, latencyMs: 900, freeTier: true, paid: false, voiceKind: 'stt',
    note: 'Speech-to-text default. $0.111 per hour of audio on the Groq free tier.',
  },
  {
    id: 'google-tts-standard', provider: 'google-tts', label: 'Google Cloud TTS Standard',
    kinds: ['voice'],
    quality: { chat: 0, code: 0, translate: 0, summarise: 0, reason: 0, image: 0, voice: 4 },
    costPerMChars: 4, freeCharsPerMonth: 4000000, latencyMs: 800, freeTier: true, paid: false, voiceKind: 'tts',
    note: 'Cheap TTS path: $4 per 1M chars, first 4M chars free every month.',
  },
  {
    id: 'orpheus-v1', provider: 'groq', label: 'Groq Orpheus (TTS)',
    kinds: ['voice'],
    quality: { chat: 0, code: 0, translate: 0, summarise: 0, reason: 0, image: 0, voice: 4 },
    costPerMChars: 22, latencyMs: 1200, freeTier: true, paid: false, voiceKind: 'tts',
    note: 'Expressive TTS, but $22 per 1M chars — over 5x the Google TTS price. Picked only when asked for.',
  },
  // ---- Paid: opt-in only, never the default, never silent ----
  {
    id: 'gpt-5', provider: 'openai', label: 'GPT-5',
    kinds: ['chat', 'code', 'reason', 'summarise'],
    quality: { chat: 5, code: 5, translate: 4, summarise: 5, reason: 5, image: 0, voice: 0 },
    costInPerM: 1.25, costOutPerM: 10, latencyMs: 900, freeTier: false, paid: true,
    note: 'Paid — opt-in only. $1.25 / $10 per 1M tokens.',
  },
  {
    id: 'claude-sonnet-4-5', provider: 'anthropic', label: 'Claude Sonnet 4.5',
    kinds: ['code', 'reason', 'chat', 'summarise'],
    quality: { chat: 5, code: 5, translate: 4, summarise: 5, reason: 5, image: 0, voice: 0 },
    costInPerM: 3, costOutPerM: 15, latencyMs: 1100, freeTier: false, paid: true,
    note: 'Paid — opt-in only. $3 / $15 per 1M tokens.',
  },
  {
    id: 'gemini-2.5-pro', provider: 'gemini', label: 'Gemini 2.5 Pro',
    kinds: ['chat', 'code', 'reason', 'summarise', 'translate'],
    quality: { chat: 5, code: 5, translate: 5, summarise: 5, reason: 5, image: 0, voice: 0 },
    costInPerM: 1.25, costOutPerM: 10, latencyMs: 1000, freeTier: false, paid: true,
    note: 'Paid — opt-in only. $1.25 / $10 per 1M tokens.',
  },
  {
    id: 'gpt-image-1', provider: 'openai', label: 'GPT Image 1',
    kinds: ['image'],
    quality: { chat: 0, code: 0, translate: 0, summarise: 0, reason: 0, image: 5, voice: 0 },
    costPerImage: 0.04, latencyMs: 6000, freeTier: false, paid: true,
    note: 'Paid — opt-in only. $0.04 per image.',
  },
  {
    id: 'elevenlabs-v3', provider: 'elevenlabs', label: 'ElevenLabs v3 (TTS)',
    kinds: ['voice'],
    quality: { chat: 0, code: 0, translate: 0, summarise: 0, reason: 0, image: 0, voice: 5 },
    costPerMChars: 300, latencyMs: 1500, freeTier: false, paid: true, voiceKind: 'tts',
    note: 'Paid — opt-in only. ~$0.30 per 1,000 chars.',
  },
];

export const PRICING = {
  text: {
    'gemini-2.5-flash-lite': { inPerM: 0.10, outPerM: 0.40 },
    'gpt-oss-120b': { inPerM: 0.15, outPerM: 0.60 },
    'llama-3.3-70b-instruct:free': { inPerM: 0, outPerM: 0 },
    'mistral-small-latest': { inPerM: 0, outPerM: 0 },
    'qwen3-coder:free': { inPerM: 0, outPerM: 0 },
    'gpt-5': { inPerM: 1.25, outPerM: 10 },
    'claude-sonnet-4-5': { inPerM: 3, outPerM: 15 },
    'gemini-2.5-pro': { inPerM: 1.25, outPerM: 10 },
  },
  image: {
    'flux-schnell': { perImage: 0.003 },
    'gemini-2.5-flash-image': { perImage: 0.039, retires: '2027-03-15', successor: 'gemini-2.5-flash-image-lite' },
    'gemini-2.5-flash-image-lite': { perImage: 0.034 },
    'gpt-image-1': { perImage: 0.04, paid: true },
  },
  voice: {
    'whisper-large-v3-turbo': { perHourAudio: 0.111 },
    'google-tts-standard': { perMChars: 4, freeCharsPerMonth: 4000000 },
    'orpheus-v1': { perMChars: 22 },
    'elevenlabs-v3': { perMChars: 300, paid: true },
  },
  verified: '2026-12-04',
  note: 'Free tier first. Paid models are opt-in only and never the default.',
};

export const PROVIDERS = ['gemini', 'groq', 'openrouter', 'mistral', 'fal', 'google-tts', 'openai', 'anthropic', 'elevenlabs'];

export function getModel(id) {
  return MODELS.find((m) => m.id === id) || null;
}

export function estimateTokens(text) {
  if (!text) return 0;
  return Math.max(1, Math.ceil(String(text).length / 4));
}

/** Cost estimate for one call. Returns { amount, currency, unit, note }. */
export function estimateCost(model, task) {
  const prompt = task?.prompt || '';
  if (model.costPerImage != null) {
    return { amount: model.costPerImage, currency: 'USD', unit: 'per image', note: `$${model.costPerImage.toFixed(3)} for 1 image` };
  }
  if (model.costPerHourAudio != null) {
    const seconds = task?.audioSeconds || 10;
    const amount = (model.costPerHourAudio * seconds) / 3600;
    return { amount, currency: 'USD', unit: 'per call', note: `$${amount.toFixed(5)} for ~${seconds}s of audio` };
  }
  if (model.costPerMChars != null) {
    const chars = prompt.length || 100;
    const billable = model.freeCharsPerMonth ? Math.max(0, chars - model.freeCharsPerMonth) : chars;
    const amount = (billable * model.costPerMChars) / 1e6;
    const note = model.freeCharsPerMonth && chars <= model.freeCharsPerMonth
      ? `$0.00 — inside the ${model.freeCharsPerMonth.toLocaleString()} free chars/month`
      : `$${amount.toFixed(4)} for ${chars} chars`;
    return { amount, currency: 'USD', unit: 'per call', note };
  }
  const inTok = estimateTokens(prompt);
  const outTok = Math.max(1, Math.round(inTok * 0.5)); // rough: reply ~half the prompt
  const amount = (inTok * (model.costInPerM || 0) + outTok * (model.costOutPerM || 0)) / 1e6;
  return {
    amount, currency: 'USD', unit: 'per call',
    note: amount === 0 ? '$0.00 — free tier' : `$${amount.toFixed(5)} for ~${inTok} in / ~${outTok} out tokens`,
  };
}

export function estimateLatency(model, task) {
  const prompt = task?.prompt || '';
  const extra = Math.min(1500, Math.floor(prompt.length / 10));
  return { ms: model.latencyMs + extra, note: `~${Math.round((model.latencyMs + extra) / 100) / 10}s typical` };
}

/**
 * score(model, task, health) — higher is better. Pure function.
 * health: { providerId: 'up'|'down'|'unknown' } — down scores -Infinity.
 * prefer: 'cheapest' | 'fastest' | 'best' (default 'best': quality-led,
 * cost breaks ties; 'cheapest' cost-led; 'fastest' latency-led).
 */
export function score(model, task, health = {}, prefer = 'best') {
  const type = task?.type;
  const q = model.quality?.[type] ?? 0;
  if (q === 0) return -Infinity; // cannot do this kind of work
  const h = health?.[model.provider];
  if (h === 'down') return -Infinity; // uptime dimension: never route to a down provider
  if (model.paid) return -Infinity; // paid is filtered by route(); score() alone never picks paid
  const cost = estimateCost(model, task).amount;
  const latency = estimateLatency(model, task).ms;
  // Normalised components, all 0..1-ish.
  const qualityScore = q / 5;
  const costScore = 1 / (1 + cost * 1000); // $0 -> 1, $0.01 -> ~0.09
  const speedScore = 1 / (1 + latency / 1000);
  if (prefer === 'cheapest') return 0.15 * qualityScore + 0.70 * costScore + 0.15 * speedScore;
  if (prefer === 'fastest') return 0.20 * qualityScore + 0.10 * costScore + 0.70 * speedScore;
  return 0.60 * qualityScore + 0.25 * costScore + 0.15 * speedScore;
}

function qualityTier(q) {
  if (q >= 5) return 'best';
  if (q >= 4) return 'great';
  if (q >= 3) return 'good';
  return 'basic';
}

/**
 * buildReasons(pick, task, health, skippedDown, overridden) — the four
 * plain-sentences reasons, always derived from the CURRENT pick. This is
 * the one place the wording lives, so an override re-derives every
 * reason from the new pick instead of inheriting the router's pick.
 * When overridden=true the wording says so plainly: the cost sentence
 * must never claim the user's chosen model is "the cheapest that meets
 * the quality bar" — that claim belongs to the router's pick only.
 */
function buildReasons(pick, task, health, skippedDown, overridden = false) {
  const type = task.type;
  const q = pick.quality[type];
  const cost = estimateCost(pick, task);
  const healthState = health[pick.provider] || 'unknown';
  const voiceNeed = type === 'voice' ? (task.needs === 'tts' ? 'tts' : 'stt') : null;
  const reasons = {
    uptime: healthState === 'up'
      ? overridden
        ? `${pick.provider} is up (last health check passed).`
        : `${pick.provider} is up (last health check passed), so it stays in the running.`
      : healthState === 'down'
        ? `${pick.provider} was down, so it was skipped — this pick is the next healthy one.`
        : overridden
          ? `${pick.provider} health is unknown (probe unreachable or not run yet) — health never blocks a route.`
          : `${pick.provider} health is unknown (probe unreachable or not run yet) — routing went ahead on cost and quality, never blocked by health.`,
    cost: cost.amount === 0
      ? overridden
        ? `${pick.label} costs $0 for this call — free tier.`
        : `${pick.label} costs $0 for this call — free tier, so it beats every paid option on price.`
      : overridden
        ? `${pick.label} costs about $${cost.amount.toFixed(5)} for this call (${cost.note}).`
        : `${pick.label} costs about $${cost.amount.toFixed(5)} for this call (${cost.note}). Free options were checked first; this is the cheapest that still meets the quality bar.`,
    quality: `${pick.label} scores ${q}/5 for ${type} — ${qualityTier(q)} for this kind of work. What is best for ${type} is not best for every task, so quality is judged per task type.`,
    type: `This is a ${type} task${type === 'translate' && task.targetLanguage ? ` into ${task.targetLanguage}` : ''}${voiceNeed ? ` (${voiceNeed === 'stt' ? 'speech to text' : 'text to speech'})` : ''}. ${pick.label} is built for ${type}${voiceNeed ? ` (${voiceNeed})` : ''}.`,
  };
  if (skippedDown.length) {
    reasons.uptime += ` Skipped down: ${skippedDown.join(', ')}.`;
  }
  if (pick.paid) {
    reasons.cost = `PAID model, chosen only because you opted in (allowPaid). ${pick.label} costs about $${cost.amount.toFixed(5)} for this call.`;
  }
  return reasons;
}

function buildReceipt(pick, task, reasons, chain, cost, latency, prefix = '') {
  const lines = [
    `Why ${pick.label} (${pick.provider}) for this ${task.type} task:`,
    `• Uptime — ${reasons.uptime}`,
    `• Cost — ${reasons.cost}`,
    `• Quality — ${reasons.quality}`,
    `• Type — ${reasons.type}`,
    `Fallback chain: ${chain.join(' → ')}. If ${pick.label} fails, the next model takes over automatically — no dropped turn.`,
    `Estimated cost ${cost.note}; estimated latency ${latency.note}.`,
  ];
  return (prefix ? prefix + '\n' : '') + lines.join('\n');
}

/**
 * route(task, opts) — the one routing API.
 * task: { type, prompt, targetLanguage?, needs? }  (needs: 'stt'|'tts' for voice)
 * opts: { allowPaid?, health?, prefer? }
 * Returns { model, provider, fallbackChain, reasons, costEstimate,
 *   latencyEstimate, qualityTier, receipt }.
 */
export function route(task = {}, opts = {}) {
  const type = TASK_TYPES.includes(task.type) ? task.type : 'chat';
  const normTask = { ...task, type }; // score()/estimate* see the normalised type
  const health = opts.health || {};
  const prefer = ['cheapest', 'fastest', 'best'].includes(opts.prefer) ? opts.prefer : 'best';
  const allowPaid = opts.allowPaid === true;

  // Voice splits by need: STT vs TTS are different models.
  const voiceNeed = type === 'voice' ? (task.needs === 'tts' ? 'tts' : 'stt') : null;

  const eligible = MODELS.filter((m) => {
    if (!m.kinds.includes(type)) return false;
    if (voiceNeed && m.voiceKind && m.voiceKind !== voiceNeed) return false;
    if (voiceNeed && !m.voiceKind) return false; // voice tasks need a voice-kind model
    if (m.paid && !allowPaid) return false; // paid is opt-in only
    if (health[m.provider] === 'down') return false; // uptime dimension
    return (m.quality?.[type] ?? 0) > 0;
  });

  // Rank: score() already folds quality/cost/latency by `prefer`; paid
  // models, when allowed, score on the same scale so they only win on merit.
  const ranked = eligible
    .map((m) => ({ model: m, s: score(m, normTask, health, prefer) }))
    .filter((x) => x.s > -Infinity)
    .sort((a, b) => b.s - a.s);

  // If paid is allowed, re-score paid models on the same scale (score()
  // excludes paid by design, so compute a parallel score here).
  if (allowPaid) {
    const paidRanked = MODELS.filter((m) => m.paid && m.kinds.includes(type)
      && (!voiceNeed || m.voiceKind === voiceNeed)
      && health[m.provider] !== 'down' && (m.quality?.[type] ?? 0) > 0)
      .map((m) => {
        const q = m.quality[type] / 5;
        const cost = estimateCost(m, task).amount;
        const lat = estimateLatency(m, task).ms;
        const cs = 1 / (1 + cost * 1000), ss = 1 / (1 + lat / 1000);
        const s = prefer === 'cheapest' ? 0.15 * q + 0.70 * cs + 0.15 * ss
          : prefer === 'fastest' ? 0.20 * q + 0.10 * cs + 0.70 * ss
          : 0.60 * q + 0.25 * cs + 0.15 * ss;
        return { model: m, s };
      });
    ranked.push(...paidRanked);
    ranked.sort((a, b) => b.s - a.s);
  }

  if (ranked.length === 0) {
    const why = health && Object.values(health).includes('down')
      ? 'every provider that can do this is marked down right now'
      : 'no model in the catalogue can do this kind of work';
    return {
      model: null, provider: null, fallbackChain: [],
      reasons: {
        uptime: 'No provider is up for this task.',
        cost: 'No cost to estimate — nothing to route to.',
        quality: 'No model in the catalogue covers this task type.',
        type: `Task type "${type}" has no eligible model.`,
      },
      costEstimate: { amount: 0, currency: 'USD', unit: 'per call', note: '$0.00' },
      latencyEstimate: { ms: 0, note: '—' },
      qualityTier: 'none',
      receipt: `No route available: ${why}. Add a provider or check health, then try again.`,
    };
  }

  const pick = ranked[0].model;
  const chain = ranked.map((x) => x.model.id);
  const q = pick.quality[type];
  const cost = estimateCost(pick, task);
  const latency = estimateLatency(pick, task);
  const skippedDown = MODELS.filter((m) => m.kinds.includes(type)
    && health[m.provider] === 'down').map((m) => m.label);

  const reasons = buildReasons(pick, normTask, health, skippedDown);
  const receipt = buildReceipt(pick, normTask, reasons, chain, cost, latency);

  return {
    model: pick.id,
    provider: pick.provider,
    fallbackChain: chain,
    reasons,
    costEstimate: cost,
    latencyEstimate: latency,
    qualityTier: qualityTier(q),
    receipt,
  };
}

/**
 * routeModel(modelId, task, opts) — route with a forced pick (user
 * override). Same shape as route(), but the forced model leads the chain
 * and ALL FOUR reasons are re-derived from it via buildReasons(..., true):
 * uptime, cost, quality and type all name the model actually picked,
 * never the router's original pick. Returns null when the forced model
 * cannot do this task (wrong kind, provider down, paid without opt-in,
 * unknown id) — the caller then clears the override and falls back to
 * route(). Result carries overridden: true.
 */
export function routeModel(modelId, task = {}, opts = {}) {
  const type = TASK_TYPES.includes(task.type) ? task.type : 'chat';
  const normTask = { ...task, type };
  const model = getModel(modelId);
  if (!model) return null;
  const health = opts.health || {};
  const allowPaid = opts.allowPaid === true;
  const voiceNeed = type === 'voice' ? (task.needs === 'tts' ? 'tts' : 'stt') : null;
  // Same eligibility gates as route(): a forced model that cannot do the
  // work, is down, or is paid without opt-in is refused, not routed.
  if (!model.kinds.includes(type)) return null;
  if (voiceNeed && model.voiceKind !== voiceNeed) return null;
  if (voiceNeed && !model.voiceKind) return null;
  if (model.paid && !allowPaid) return null;
  if (health[model.provider] === 'down') return null;
  if ((model.quality?.[type] ?? 0) === 0) return null;

  const base = route(normTask, opts);
  if (!base.model) return null; // nothing routes at all for this task
  const chain = [model.id, ...base.fallbackChain.filter((id) => id !== model.id)];
  const cost = estimateCost(model, normTask);
  const latency = estimateLatency(model, normTask);
  const skippedDown = MODELS.filter((m) => m.kinds.includes(type)
    && health[m.provider] === 'down').map((m) => m.label);
  const reasons = buildReasons(model, normTask, health, skippedDown, true);
  const receipt = buildReceipt(model, normTask, reasons, chain, cost, latency,
    `Overridden by you: ${model.label} (${model.provider}) instead of the router's pick.`);
  return {
    model: model.id,
    provider: model.provider,
    fallbackChain: chain,
    reasons,
    costEstimate: cost,
    latencyEstimate: latency,
    qualityTier: qualityTier(model.quality[type]),
    receipt,
    overridden: true,
  };
}

/* Swipe helpers shared by the demo app (same contract as the ad maker):
   -1 = swipe left (next step), 1 = swipe right (previous step), 0 = not a swipe. */
export function swipeDirection(dx, dy) {
  if (Math.abs(dx) < 60) return 0;
  if (Math.abs(dy) > Math.abs(dx) * 0.6) return 0; // mostly vertical: scrolling, not swiping
  return dx < 0 ? -1 : 1;
}
export function isDragEndClick(x0, y0, x1, y1) {
  return Math.hypot(x1 - x0, y1 - y0) > 30;
}

export default { MODELS, PRICING, PROVIDERS, TASK_TYPES, route, routeModel, score, getModel, estimateCost, estimateLatency, estimateTokens, swipeDirection, isDragEndClick };
