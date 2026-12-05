/* AI Model Router — shared, pluggable routing module.
   Zero dependencies. Works in the browser (ESM import) and in Node.
   Pure logic: no network calls, no keys, no DOM — any app can import it.

   Routing policy — four dimensions, all explicit and visible in the
   route receipt:
     1. Uptime  — providers marked down in opts.health are skipped.
     2. Cost    — free tier first; paid models are opt-in only.
     3. Quality — per task type; best for translation != best for code.
     4. Type    — chat, code, translate, summarise, reason, image, voice.
   Plus, since Dec 5 2026, a fifth input that rides on cost: free-tier
   allowance. A model whose daily free allowance is used up
   (opts.usage, from usage.js) is skipped and the skip is named in the
   cost reason, with the cap itself — the next-best free model takes
   over. Task options architecture / bulk / smallEdit ask for a
   specialist role (frontier / workhorse / small-edit); Tinsel Alpha
   is eligible only for small-edit work, never reasoning or planning.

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
  // ERNIE 5.5 Flash (via OpenRouter, free) — the verified
  // translation base (Dec 5, 2026): 6/6 clean meaning-based
  // Telugu/Hindi turns live at max_tokens 1000, 1.2–3.3 s/turn.
  // It is a reasoning model: it needs max_tokens 1000 and a
  // strict "output ONLY the translation" prompt, or the reasoning
  // budget eats the answer (at 300 tokens it returned empty on
  // 2 of 6 turns, and its sibling Nemotron Lightning returned
  // empty on 3 of 6 even at 1000). Second in the translate chain
  // behind Groq (Groq is faster at ~450 ms); the base engine for
  // JusTalk's text-translation fallback.
  {
    id: 'baidu/ernie-5.5-flash-preview:free', provider: 'openrouter', label: 'ERNIE 5.5 Flash (OpenRouter free)',
    kinds: ['translate'],
    quality: { chat: 0, code: 0, translate: 5, summarise: 0, reason: 0, image: 0, voice: 0 },
    costInPerM: 0, costOutPerM: 0, latencyMs: 2000, freeTier: true, paid: false,
    freeLimits: { rpd: 1000, rpm: 20, reset: 'daily' },
    note: 'Verified translation base (Dec 5, 2026): 6/6 clean meaning-based Telugu/Hindi turns live, 1.2–3.3 s/turn. $0 on OpenRouter free models — 1,000 requests/day after $10 lifetime credits, 20/min, resets midnight UTC. Call with max_tokens 1000 and an output-only prompt (reasoning eats a 300-token budget).',
    caveats: ['Needs max_tokens 1000 + a strict output-only prompt — at 300 tokens the reasoning budget starves the answer.', 'Free tier: 1,000 requests/day (after $10 lifetime credits), 20/min, resets midnight UTC.'],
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
  // ---- Free tier: new models, Dec 5 2026 (verified by web search) ----
  // Gemini 3.8 Flash — top-tier reasoning/coding/architecture. Its
  // 20/day free cap is a first-class routing input (see freeLimits):
  // the router skips it once the allowance is used up and says so.
  {
    id: 'gemini-3.8-flash', provider: 'gemini', label: 'Gemini 3.8 Flash',
    kinds: ['chat', 'code', 'translate', 'summarise', 'reason'],
    quality: { chat: 4, code: 5, translate: 3, summarise: 4, reason: 5, image: 0, voice: 0 },
    costInPerM: 0.75, costOutPerM: 3.75, latencyMs: 450, freeTier: true, paid: false,
    role: 'frontier',
    freeLimits: { rpd: 20, rpm: 5, tpm: 250000, reset: 'midnight-pacific' },
    note: 'Top-tier reasoning, coding and architecture (DeepSWE v1.1 73.7%, Terminal-bench 2.1 89.4%, 1M context, 64k output). $0.75 in / $3.75 out per 1M tokens through Dec 31, 2026 — $1.50 / $7.50 from Jan 1, 2027. Translate is not its strength; Groq stays the translate default.',
    caveats: ['Free tier: 20 requests/day per project, resets midnight Pacific — the router skips it once used up and names the cap.', 'Price rises Jan 1, 2027 ($1.50 / $7.50 per 1M tokens).'],
  },
  // Nemotron 3 Ultra — the volume workhorse. Frontier reasoning,
  // agentic workflows and tool use, with a 10,000/day free trial:
  // the pick when Gemini's 20/day cap is hit or the task needs many calls.
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b', provider: 'nvidia', label: 'Nemotron 3 Ultra',
    kinds: ['chat', 'code', 'reason'],
    quality: { chat: 4, code: 5, translate: 0, summarise: 0, reason: 5, image: 0, voice: 0 },
    costInPerM: 0, costOutPerM: 0, latencyMs: 800, freeTier: true, paid: false,
    role: 'workhorse',
    freeLimits: { rpd: 10000, rpm: 40, concurrent: 3, reset: 'daily' },
    note: 'Frontier reasoning, agentic workflows and tool use, 1M context. $0 on the NVIDIA free trial (also on OpenRouter as nvidia/nemotron-3-ultra-550b-a55b:free — 50/day, 20/min; 1,000/day after $10 lifetime credits). The volume workhorse for bulk code/reasoning.',
    caveats: ['Free trial terms are evaluation-only — NVIDIA may use prompts to improve models.', 'Max 3 concurrent requests on the trial.'],
  },
  // Tinsel Alpha — SMALL model for repetitive edits, tool calls and
  // extraction. It is eligible ONLY for small-edit work (role gate in
  // score()/route()): never architecture, reasoning or planning.
  {
    id: 'stealth/tinsel-alpha', provider: 'openrouter', label: 'Tinsel Alpha',
    kinds: ['code'],
    quality: { chat: 0, code: 4, translate: 0, summarise: 0, reason: 0, image: 0, voice: 0 },
    costInPerM: 0, costOutPerM: 0, latencyMs: 300, freeTier: true, paid: false,
    role: 'small-edit',
    freeLimits: { note: 'No published daily limit — stealth preview' },
    note: 'SMALL model for repetitive edits, tool calls and extraction (1M context, tool calling + structured outputs). $0 in/out during the stealth preview — no announced end date, no post-stealth pricing. Also via the Vercel AI Gateway. Small-edit steps only, never architecture or planning.',
    caveats: ['Never picked for reasoning, architecture or planning — small edits only.', 'No published benchmarks, no named lab, no Zero Data Retention.'],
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
    'baidu/ernie-5.5-flash-preview:free': { inPerM: 0, outPerM: 0 },
    'gemini-3.8-flash': { inPerM: 0.75, outPerM: 3.75 },
    'nvidia/nemotron-3-ultra-550b-a55b': { inPerM: 0, outPerM: 0 },
    'stealth/tinsel-alpha': { inPerM: 0, outPerM: 0 },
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

export const PROVIDERS = ['gemini', 'groq', 'openrouter', 'mistral', 'fal', 'google-tts', 'openai', 'anthropic', 'elevenlabs', 'nvidia'];

export function getModel(id) {
  return MODELS.find((m) => m.id === id) || null;
}

/**
 * Free-tier limits, in plain words. A model carries freeLimits when
 * its free tier has a published cap (rpd/rpm/tpm) or a caveat worth
 * showing (Tinsel: no published limit, stealth preview). The rpd cap
 * is the one routing enforces (see route() + usage.js); rpm/tpm are
 * shown in the UI as the limit the provider publishes.
 * reset: 'midnight-pacific' (Gemini — per-project day ends at midnight
 * Pacific) or 'daily' (UTC day). usage.js turns the reset rule into
 * the "today" bucket; route() only sees the used counts.
 */
export function freeLimitResetLabel(reset) {
  return reset === 'midnight-pacific' ? 'midnight Pacific' : 'midnight UTC';
}

export function freeLimitText(model) {
  const fl = model?.freeLimits;
  if (!fl) return null;
  const parts = [];
  if (fl.rpd != null) parts.push(`${fl.rpd.toLocaleString()} requests/day`);
  if (fl.rpm != null) parts.push(`${fl.rpm}/min`);
  if (fl.tpm != null) parts.push(`${Math.round(fl.tpm / 1000).toLocaleString()}K tokens/min`);
  if (fl.concurrent != null) parts.push(`max ${fl.concurrent} concurrent`);
  if (fl.note) parts.push(fl.note);
  if (fl.reset) parts.push(`resets ${freeLimitResetLabel(fl.reset)}`);
  return parts.join(' · ') || null;
}

/**
 * role — what a model is FOR, beyond its per-task quality scores.
 *   frontier   — top-tier reasoning/coding/architecture (Gemini 3.8 Flash)
 *   workhorse  — high-volume bulk work (Nemotron 3 Ultra, 10,000/day)
 *   small-edit — small fast model for repetitive edits (Tinsel Alpha)
 *   undefined  — generalist, no role bonus, no gate.
 * A task asks for a role with a task option — architecture, bulk or
 * smallEdit — and the matching role earns ROLE_BONUS in score(), so
 * the right specialist wins without changing any plain-task pick:
 * with no task option every model scores exactly as before.
 * The small-edit role is also a GATE: Tinsel is eligible only when
 * task.smallEdit is set, so it can never be the pick for reasoning,
 * architecture or planning work.
 */
export const ROLE_BONUS = 0.20;

export function roleBonus(model, task) {
  if (!task || !model?.role) return 0;
  if (task.architecture && model.role === 'frontier') return ROLE_BONUS;
  if (task.bulk && model.role === 'workhorse') return ROLE_BONUS;
  if (task.smallEdit && model.role === 'small-edit') return ROLE_BONUS;
  return 0;
}

export function roleWhy(model, task) {
  if (!task || !model?.role) return '';
  if (task.architecture && model.role === 'frontier') return ' Top-tier frontier pick for architecture / deep-reasoning work.';
  if (task.bulk && model.role === 'workhorse') return ' Volume workhorse for bulk work — 10,000 free requests/day.';
  if (task.smallEdit && model.role === 'small-edit') return ' Small fast model for this small edit — not a frontier model.';
  return '';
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
  if (model.role === 'small-edit' && !task?.smallEdit) return -Infinity; // small-edit model: small edits only, never reasoning/architecture/planning
  const cost = estimateCost(model, task).amount;
  const latency = estimateLatency(model, task).ms;
  // Normalised components, all 0..1-ish.
  const qualityScore = q / 5;
  const costScore = 1 / (1 + cost * 1000); // $0 -> 1, $0.01 -> ~0.09
  const speedScore = 1 / (1 + latency / 1000);
  let base;
  if (prefer === 'cheapest') base = 0.15 * qualityScore + 0.70 * costScore + 0.15 * speedScore;
  else if (prefer === 'fastest') base = 0.20 * qualityScore + 0.10 * costScore + 0.70 * speedScore;
  else base = 0.60 * qualityScore + 0.25 * costScore + 0.15 * speedScore;
  // Role bonus: the task asked for a specialist (architecture / bulk /
  // smallEdit) and this model is that specialist. With no task option
  // the bonus is 0 for every model, so plain-task picks are unchanged.
  return base + roleBonus(model, task);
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
function buildReasons(pick, task, health, skippedDown, overridden = false, skippedCaps = []) {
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
    quality: `${pick.label} scores ${q}/5 for ${type} — ${qualityTier(q)} for this kind of work. What is best for ${type} is not best for every task, so quality is judged per task type.${roleWhy(pick, task)}`,
    type: `This is a ${type} task${type === 'translate' && task.targetLanguage ? ` into ${task.targetLanguage}` : ''}${voiceNeed ? ` (${voiceNeed === 'stt' ? 'speech to text' : 'text to speech'})` : ''}. ${pick.label} is built for ${type}${voiceNeed ? ` (${voiceNeed})` : ''}.`,
  };
  if (skippedDown.length) {
    reasons.uptime += ` Skipped down: ${skippedDown.join(', ')}.`;
  }
  if (pick.paid) {
    reasons.cost = `PAID model, chosen only because you opted in (allowPaid). ${pick.label} costs about $${cost.amount.toFixed(5)} for this call.`;
  }
  // A frontier pick for an architecture task is NOT the cheapest free
  // model — the plain "cheapest that still meets the quality bar"
  // sentence would be false. Say so plainly: quality outranked price
  // because the task asked for top-tier reasoning.
  if (!pick.paid && !overridden && task.architecture && pick.role === 'frontier' && cost.amount > 0) {
    reasons.cost = `${pick.label} costs about $${cost.amount.toFixed(5)} for this call (${cost.note}). It costs more than the cheapest free model — but this is an architecture task, so top-tier reasoning outranks price here.`;
  }
  // Free-tier caps are a routing input, not a label: a model skipped
  // for an exhausted allowance is named here, with the cap itself, so
  // the user sees WHY the next-best free model took over.
  if (skippedCaps.length) {
    reasons.cost += ` Skipped ${skippedCaps.map((c) => `${c.label} — its free tier allows ${c.cap.toLocaleString()} requests/day and ${c.used.toLocaleString()} are already used (resets ${freeLimitResetLabel(c.reset)})`).join('; ')}.`;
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
 * task: { type, prompt, targetLanguage?, needs?, architecture?, bulk?, smallEdit? }
 *   architecture — deep-reasoning / architecture work: the frontier
 *     model (Gemini 3.8 Flash) earns the role bonus.
 *   bulk — many calls: the high-volume workhorse (Nemotron 3 Ultra)
 *     earns the role bonus.
 *   smallEdit — a small, repetitive edit: the small-edit model
 *     (Tinsel Alpha) is eligible and earns the role bonus; without
 *     this flag it is never picked.
 * opts: { allowPaid?, health?, prefer?, usage? }
 *   usage — { modelId: requests used today } from usage.js
 *     (getUsageMap). A free model whose freeLimits.rpd allowance is
 *     used up is skipped, the skip is named in the cost reason
 *     ("its free tier allows 20 requests/day and 20 are already
 *     used"), and the result carries skippedCaps — routing falls back
 *     to the next-best free model, never silently past the cap.
 * Returns { model, provider, fallbackChain, reasons, costEstimate,
 *   latencyEstimate, qualityTier, receipt, skippedCaps }.
 */
export function route(task = {}, opts = {}) {
  const type = TASK_TYPES.includes(task.type) ? task.type : 'chat';
  const normTask = { ...task, type }; // score()/estimate* see the normalised type
  const health = opts.health || {};
  const prefer = ['cheapest', 'fastest', 'best'].includes(opts.prefer) ? opts.prefer : 'best';
  const allowPaid = opts.allowPaid === true;
  const usage = opts.usage || {};

  // Voice splits by need: STT vs TTS are different models.
  const voiceNeed = type === 'voice' ? (task.needs === 'tts' ? 'tts' : 'stt') : null;

  const skippedCaps = [];
  const eligible = MODELS.filter((m) => {
    if (!m.kinds.includes(type)) return false;
    if (voiceNeed && m.voiceKind && m.voiceKind !== voiceNeed) return false;
    if (voiceNeed && !m.voiceKind) return false; // voice tasks need a voice-kind model
    if (m.paid && !allowPaid) return false; // paid is opt-in only
    if (health[m.provider] === 'down') return false; // uptime dimension
    if (m.role === 'small-edit' && !normTask.smallEdit) return false; // small-edit model: small edits only
    // Free-tier dimension: an exhausted daily allowance is a hard skip,
    // named in the reasons — the next-best free model takes over.
    const rpd = m.freeLimits?.rpd;
    if (rpd != null && (usage[m.id] || 0) >= rpd) {
      skippedCaps.push({ model: m.id, label: m.label, cap: rpd, used: usage[m.id] || 0, reset: m.freeLimits.reset || 'daily' });
      return false;
    }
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
    const why = skippedCaps.length
      ? `every model that can do this has used up its free-tier allowance (${skippedCaps.map((c) => `${c.label}: ${c.used.toLocaleString()}/${c.cap.toLocaleString()} requests today`).join('; ')})`
      : health && Object.values(health).includes('down')
        ? 'every provider that can do this is marked down right now'
        : 'no model in the catalogue can do this kind of work';
    return {
      model: null, provider: null, fallbackChain: [],
      reasons: {
        uptime: 'No provider is up for this task.',
        cost: skippedCaps.length
          ? `Nothing to route to — ${skippedCaps.map((c) => `${c.label} used up its free tier (${c.used.toLocaleString()}/${c.cap.toLocaleString()} requests today, resets ${freeLimitResetLabel(c.reset)})`).join('; ')}.`
          : 'No cost to estimate — nothing to route to.',
        quality: 'No model in the catalogue covers this task type.',
        type: `Task type "${type}" has no eligible model.`,
      },
      costEstimate: { amount: 0, currency: 'USD', unit: 'per call', note: '$0.00' },
      latencyEstimate: { ms: 0, note: '—' },
      qualityTier: 'none',
      receipt: `No route available: ${why}. Add a provider or check health, then try again.`,
      skippedCaps,
    };
  }

  const pick = ranked[0].model;
  const chain = ranked.map((x) => x.model.id);
  const q = pick.quality[type];
  const cost = estimateCost(pick, task);
  const latency = estimateLatency(pick, task);
  const skippedDown = MODELS.filter((m) => m.kinds.includes(type)
    && health[m.provider] === 'down').map((m) => m.label);

  const reasons = buildReasons(pick, normTask, health, skippedDown, false, skippedCaps);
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
    skippedCaps,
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
  // A small-edit model forced onto a non-small-edit task is refused
  // too, and a forced model whose free-tier allowance is used up is
  // refused — the caller clears the override and falls back to route(),
  // which names the exhausted cap in its reasons.
  if (!model.kinds.includes(type)) return null;
  if (voiceNeed && model.voiceKind !== voiceNeed) return null;
  if (voiceNeed && !model.voiceKind) return null;
  if (model.paid && !allowPaid) return null;
  if (health[model.provider] === 'down') return null;
  if ((model.quality?.[type] ?? 0) === 0) return null;
  if (model.role === 'small-edit' && !normTask.smallEdit) return null;
  const rpd = model.freeLimits?.rpd;
  if (rpd != null && ((opts.usage || {})[model.id] || 0) >= rpd) return null;

  const base = route(normTask, opts);
  if (!base.model) return null; // nothing routes at all for this task
  const chain = [model.id, ...base.fallbackChain.filter((id) => id !== model.id)];
  const cost = estimateCost(model, normTask);
  const latency = estimateLatency(model, normTask);
  const skippedDown = MODELS.filter((m) => m.kinds.includes(type)
    && health[m.provider] === 'down').map((m) => m.label);
  const reasons = buildReasons(model, normTask, health, skippedDown, true, base.skippedCaps || []);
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
    skippedCaps: base.skippedCaps || [],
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

export default { MODELS, PRICING, PROVIDERS, TASK_TYPES, route, routeModel, score, getModel, estimateCost, estimateLatency, estimateTokens, freeLimitText, freeLimitResetLabel, roleBonus, roleWhy, ROLE_BONUS, swipeDirection, isDragEndClick };
