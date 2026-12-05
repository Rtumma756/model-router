/* GET /api/health — live provider health, no keys needed.
   Probes each provider's unauthenticated model-list endpoint with a
   short timeout. ANY HTTP response counts as UP — including 401/400/403
   (an auth error proves the endpoint is alive). Only a network error or
   a timeout counts as DOWN. Cached server-side in memory for 60s.
   If this probe itself is unreachable, the client treats every provider
   as "unknown" and routes on cost/quality as normal — health NEVER
   blocks routing. */
const PROBES = [
  { id: 'gemini', label: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/models' },
  { id: 'groq', label: 'Groq', url: 'https://api.groq.com/openai/v1/models' },
  { id: 'openrouter', label: 'OpenRouter', url: 'https://openrouter.ai/api/v1/models' },
  { id: 'mistral', label: 'Mistral', url: 'https://api.mistral.ai/v1/models' },
  { id: 'fal', label: 'fal.ai (FLUX)', url: 'https://api.fal.ai/v1/models' },
  { id: 'google-tts', label: 'Google Cloud TTS', url: 'https://texttospeech.googleapis.com/v1/voices' },
  { id: 'openai', label: 'OpenAI', url: 'https://api.openai.com/v1/models' },
  { id: 'anthropic', label: 'Anthropic', url: 'https://api.anthropic.com/v1/models' },
  { id: 'elevenlabs', label: 'ElevenLabs', url: 'https://api.elevenlabs.io/v1/models' },
];

let cache = null; // { at, result }
const CACHE_MS = 60 * 1000;
const TIMEOUT_MS = 5000;

async function probeOne(p) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const started = Date.now();
  try {
    const r = await fetch(p.url, { signal: ctrl.signal, redirect: 'follow' });
    return { id: p.id, label: p.label, status: 'up', httpStatus: r.status, ms: Date.now() - started };
  } catch (e) {
    return { id: p.id, label: p.label, status: 'down', httpStatus: null, ms: Date.now() - started, error: String(e && e.name || e) };
  } finally {
    clearTimeout(t);
  }
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) {
    res.status(200).json({ ...cache.result, cached: true });
    return;
  }
  const providers = await Promise.all(PROBES.map(probeOne));
  const result = { checkedAt: new Date(now).toISOString(), providers, cached: false };
  cache = { at: now, result };
  res.status(200).json(result);
}
