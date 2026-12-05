/* Model Router node regression — pure-logic checks on router.js.
   Run: node tests/regression.mjs  (exit 0 = green) */
import R from '../router.js';
const { route, routeModel, score, MODELS, PRICING, getModel, estimateCost, estimateLatency, estimateTokens, swipeDirection, isDragEndClick } = R;

let failures = 0, count = 0;
function check(name, ok, extra = '') {
  count++;
  console.log((ok ? '  PASS ' : '  FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!ok) failures++;
}

// ---- catalogue ----
check('catalogue has free + paid models', MODELS.length >= 12 && MODELS.some((m) => m.paid) && MODELS.some((m) => !m.paid));
check('every model has id/provider/label/kinds/quality', MODELS.every((m) => m.id && m.provider && m.label && Array.isArray(m.kinds) && m.quality));
check('every task type is covered by a free model', ['chat', 'code', 'translate', 'summarise', 'reason', 'image', 'voice'].every((t) =>
  MODELS.some((m) => !m.paid && m.kinds.includes(t) && (m.quality[t] || 0) > 0)));
check('paid models are flagged paid:true', MODELS.filter((m) => m.paid).every((m) => m.paid === true));
check('paid list includes GPT-5, Claude, Gemini Pro, GPT Image 1, ElevenLabs',
  ['gpt-5', 'claude-sonnet-4-5', 'gemini-2.5-pro', 'gpt-image-1', 'elevenlabs-v3'].every((id) => getModel(id)?.paid));
check('getModel unknown returns null', getModel('nope') === null);
check('pricing table verified Dec 4 2026', PRICING.verified === '2026-12-04');
check('pricing: gemini flash-lite 0.10/0.40', PRICING.text['gemini-2.5-flash-lite'].inPerM === 0.10 && PRICING.text['gemini-2.5-flash-lite'].outPerM === 0.40);
check('pricing: gpt-oss-120b 0.15/0.60', PRICING.text['gpt-oss-120b'].inPerM === 0.15 && PRICING.text['gpt-oss-120b'].outPerM === 0.60);
check('pricing: flux 0.003/image', PRICING.image['flux-schnell'].perImage === 0.003);
check('pricing: nano banana 0.039 retires 2027-03-15', PRICING.image['gemini-2.5-flash-image'].perImage === 0.039 && PRICING.image['gemini-2.5-flash-image'].retires === '2027-03-15');
check('pricing: nano banana 2 lite 0.034 successor', PRICING.image['gemini-2.5-flash-image-lite'].perImage === 0.034);
check('pricing: google tts 4/1M chars, 4M free', PRICING.voice['google-tts-standard'].perMChars === 4 && PRICING.voice['google-tts-standard'].freeCharsPerMonth === 4000000);
check('pricing: orpheus 22/1M chars', PRICING.voice['orpheus-v1'].perMChars === 22);

// ---- routing picks ----
const tr = route({ type: 'translate', prompt: 'Hello', targetLanguage: 'Spanish' }, {});
check('translate defaults to Groq gpt-oss-120b', tr.model === 'gpt-oss-120b', tr.model);
check('translate pick is free', !getModel(tr.model).paid);
const code = route({ type: 'code', prompt: 'reverse a string' }, {});
check('code goes to the strongest free coder', code.model === 'gpt-oss-120b', code.model);
const chat = route({ type: 'chat', prompt: 'hi' }, {});
check('chat picks a free model', chat.model && !getModel(chat.model).paid, chat.model);
const img = route({ type: 'image', prompt: 'a cat' }, {});
check('image defaults to the quality pick (prefer=best)', img.model === 'gemini-2.5-flash-image', img.model);
const imgCheap = route({ type: 'image', prompt: 'a cat' }, { prefer: 'cheapest' });
check('image with prefer=cheapest picks FLUX schnell', imgCheap.model === 'flux-schnell', imgCheap.model);
const imgBest = route({ type: 'image', prompt: 'a cat' }, { prefer: 'best' });
check('image with prefer=best picks the quality image model', imgBest.model === 'gemini-2.5-flash-image', imgBest.model);
const stt = route({ type: 'voice', prompt: '', needs: 'stt' }, {});
check('voice stt goes to Groq Whisper', stt.model === 'whisper-large-v3-turbo', stt.model);
const tts = route({ type: 'voice', prompt: 'Hello there', needs: 'tts' }, {});
check('voice tts goes to Google TTS (cheap path)', tts.model === 'google-tts-standard', tts.model);
const sum = route({ type: 'summarise', prompt: 'long text here' }, {});
check('summarise picks a free model', sum.model && !getModel(sum.model).paid, sum.model);
const reason = route({ type: 'reason', prompt: 'why is the sky blue' }, {});
check('reason picks a free model', reason.model && !getModel(reason.model).paid, reason.model);

// ---- paid exclusion by default ----
for (const t of ['chat', 'code', 'translate', 'reason', 'image', 'voice']) {
  const r = route({ type: t, prompt: 'x', needs: t === 'voice' ? 'stt' : undefined }, {});
  check(`paid excluded by default for ${t}`, r.model === null || !getModel(r.model).paid, r.model);
  check(`fallback chain has no paid model for ${t}`, r.fallbackChain.every((id) => !getModel(id).paid));
}
const paidOk = route({ type: 'code', prompt: 'x' }, { allowPaid: true });
check('allowPaid lets paid models into the chain', paidOk.fallbackChain.some((id) => getModel(id).paid));
check('paid models never win on cost alone (gpt-oss still first for code with allowPaid)',
  paidOk.model === 'gpt-oss-120b', paidOk.model);

// ---- fallback chain order ----
check('fallback chain starts with the pick', tr.fallbackChain[0] === tr.model);
check('fallback chain has >1 entry for translate', tr.fallbackChain.length > 1);
check('fallback chain has no duplicates', new Set(tr.fallbackChain).size === tr.fallbackChain.length);
check('fallback chain only contains models that do the task',
  tr.fallbackChain.every((id) => getModel(id).kinds.includes('translate')));

// ---- health-down skip (seamless fallback) ----
const downGroq = route({ type: 'translate', prompt: 'Hello' }, { health: { groq: 'down' } });
check('health-down provider is skipped', downGroq.model !== 'gpt-oss-120b' && downGroq.provider !== 'groq', downGroq.model);
check('health-down still routes (fallback engages)', downGroq.model !== null);
check('health-down receipt names the skip', /Skipped down/.test(downGroq.reasons.uptime) || /down/.test(downGroq.receipt), downGroq.receipt.slice(0, 120));
const allDown = route({ type: 'translate', prompt: 'Hello' }, { health: { groq: 'down', gemini: 'down', openrouter: 'down', mistral: 'down' } });
check('all providers down returns a null model, not a crash', allDown.model === null && allDown.fallbackChain.length === 0);
check('all-down receipt is plain words', /No route available/.test(allDown.receipt));
const unknownHealth = route({ type: 'translate', prompt: 'Hello' }, { health: {} });
check('unknown health never blocks routing', unknownHealth.model === 'gpt-oss-120b');
check('unknown health receipt says so', /unknown/.test(unknownHealth.reasons.uptime));

// ---- score() ----
check('score: translate favours gpt-oss over flash-lite',
  score(getModel('gpt-oss-120b'), { type: 'translate', prompt: 'hi' }) > score(getModel('gemini-2.5-flash-lite'), { type: 'translate', prompt: 'hi' }));
check('score: down provider scores -Infinity',
  score(getModel('gpt-oss-120b'), { type: 'translate', prompt: 'hi' }, { groq: 'down' }) === -Infinity);
check('score: wrong-kind model scores -Infinity',
  score(getModel('flux-schnell'), { type: 'translate', prompt: 'hi' }) === -Infinity);
check('score: paid model scores -Infinity (never picked by score alone)',
  score(getModel('gpt-5'), { type: 'chat', prompt: 'hi' }) === -Infinity);
// At a long prompt the per-token price gap is real money, so 'cheapest'
// must prefer the $0 model over the $0.15/1M one.
const longPrompt = 'x'.repeat(40000);
check('score: cheapest prefers the $0 model on a long prompt',
  score(getModel('llama-3.3-70b-instruct:free'), { type: 'chat', prompt: longPrompt }, {}, 'cheapest')
  > score(getModel('gpt-oss-120b'), { type: 'chat', prompt: longPrompt }, {}, 'cheapest'));
check('score: fastest prefers the lowest-latency model',
  score(getModel('gemini-2.5-flash-lite'), { type: 'chat', prompt: 'hi' }, {}, 'fastest')
  > score(getModel('llama-3.3-70b-instruct:free'), { type: 'chat', prompt: 'hi' }, {}, 'fastest'));

// ---- price math ----
check('estimateTokens ~4 chars per token', estimateTokens('abcdefgh') === 2 && estimateTokens('') === 0);
const cFree = estimateCost(getModel('llama-3.3-70b-instruct:free'), { type: 'chat', prompt: 'hello world' });
check('free model costs $0', cFree.amount === 0 && /free tier/.test(cFree.note));
const cFlux = estimateCost(getModel('flux-schnell'), { type: 'image', prompt: 'a cat' });
check('flux costs $0.003 per image', cFlux.amount === 0.003);
const cNano = estimateCost(getModel('gemini-2.5-flash-image'), { type: 'image', prompt: 'a cat' });
check('nano banana costs $0.039 per image', cNano.amount === 0.039);
const cTtsFree = estimateCost(getModel('google-tts-standard'), { type: 'voice', prompt: 'Hello' });
check('google tts inside the free allowance costs $0', cTtsFree.amount === 0 && /free chars/.test(cTtsFree.note));
const cTtsBig = estimateCost(getModel('google-tts-standard'), { type: 'voice', prompt: 'x'.repeat(5000000) });
check('google tts over the allowance bills only the excess', Math.abs(cTtsBig.amount - (1000000 * 4) / 1e6) < 1e-9, String(cTtsBig.amount));
const cOrpheus = estimateCost(getModel('orpheus-v1'), { type: 'voice', prompt: 'x'.repeat(1000) });
check('orpheus costs more than google tts for the same text',
  cOrpheus.amount > estimateCost(getModel('google-tts-standard'), { type: 'voice', prompt: 'x'.repeat(1000) }).amount);
const cText = estimateCost(getModel('gpt-oss-120b'), { type: 'chat', prompt: 'x'.repeat(4000) });
check('text cost math: 1000 in tokens at $0.15 + 500 out at $0.60',
  Math.abs(cText.amount - (1000 * 0.15 + 500 * 0.60) / 1e6) < 1e-9, String(cText.amount));
const lat = estimateLatency(getModel('gpt-oss-120b'), { type: 'chat', prompt: 'hi' });
check('latency estimate is a positive ms number', lat.ms > 0 && /s typical/.test(lat.note));

// ---- receipt contents ----
for (const [name, r] of [['translate', tr], ['code', code], ['image', img], ['voice-tts', tts]]) {
  check(`receipt for ${name} covers all four dimensions`,
    /Uptime/.test(r.receipt) && /Cost/.test(r.receipt) && /Quality/.test(r.receipt) && /Type/.test(r.receipt));
  check(`receipt for ${name} names the fallback chain`, /Fallback chain/.test(r.receipt));
  check(`reasons for ${name} have all four keys`,
    ['uptime', 'cost', 'quality', 'type'].every((k) => typeof r.reasons[k] === 'string' && r.reasons[k].length > 0));
  check(`route result for ${name} has cost + latency + tier`,
    r.costEstimate && r.latencyEstimate && ['best', 'great', 'good', 'basic'].includes(r.qualityTier));
}
check('translate receipt names the target language',
  /Spanish/.test(route({ type: 'translate', prompt: 'hi', targetLanguage: 'Spanish' }, {}).receipt));
check('unknown type falls back to chat, not a crash',
  route({ type: 'dance', prompt: 'hi' }, {}).model !== null);

// ---- routeModel() override: all four reasons re-derive from the pick ----
const healthUp = { gemini: 'up', groq: 'up', openrouter: 'up', mistral: 'up' };
const over = routeModel('gemini-2.5-flash-lite', { type: 'translate', prompt: 'Hello', targetLanguage: 'Spanish' }, { health: healthUp });
check('routeModel override picks the forced model', over && over.model === 'gemini-2.5-flash-lite', over && over.model);
check('routeModel marks the result overridden', over && over.overridden === true);
check('routeModel chain starts with the forced model', over && over.fallbackChain[0] === 'gemini-2.5-flash-lite');
check('routeModel chain still contains the router pick', over && over.fallbackChain.includes('gpt-oss-120b'));
check('routeModel chain has no duplicates', over && new Set(over.fallbackChain).size === over.fallbackChain.length);
check('routeModel uptime reason names the new pick, not the old one',
  over && /gemini is up/.test(over.reasons.uptime) && !/groq/.test(over.reasons.uptime), over && over.reasons.uptime);
check('routeModel cost reason names the new pick',
  over && /Gemini 2\.5 Flash-Lite costs/.test(over.reasons.cost), over && over.reasons.cost);
check('routeModel quality reason names the new pick',
  over && /Gemini 2\.5 Flash-Lite scores/.test(over.reasons.quality), over && over.reasons.quality);
check('routeModel type reason names the new pick',
  over && /Gemini 2\.5 Flash-Lite is built for translate/.test(over.reasons.type), over && over.reasons.type);
check('routeModel receipt notes the override and the chain',
  over && /Overridden by you/.test(over.receipt) && /Fallback chain/.test(over.receipt));
check('routeModel cost/latency come from the forced model',
  over && Math.abs(over.costEstimate.amount - estimateCost(getModel('gemini-2.5-flash-lite'), { type: 'translate', prompt: 'Hello' }).amount) < 1e-12
  && over.latencyEstimate.ms === estimateLatency(getModel('gemini-2.5-flash-lite'), { type: 'translate', prompt: 'Hello' }).ms);
check('routeModel unknown id returns null', routeModel('nope', { type: 'chat', prompt: 'hi' }, {}) === null);
check('routeModel wrong-kind model returns null', routeModel('flux-schnell', { type: 'translate', prompt: 'hi' }, {}) === null);
check('routeModel down-provider model returns null', routeModel('gemini-2.5-flash-lite', { type: 'translate', prompt: 'hi' }, { health: { gemini: 'down' } }) === null);
check('routeModel paid model returns null unless allowPaid', routeModel('gpt-5', { type: 'chat', prompt: 'hi' }, {}) === null
  && routeModel('gpt-5', { type: 'chat', prompt: 'hi' }, { allowPaid: true })?.model === 'gpt-5');
check('routeModel voice tts override names the model in the type reason',
  /Orpheus/.test(routeModel('orpheus-v1', { type: 'voice', prompt: 'Hello', needs: 'tts' }, {}).reasons.type));
check('routeModel unknown health still re-derives the uptime reason from the pick',
  /gemini/.test(routeModel('gemini-2.5-flash-lite', { type: 'translate', prompt: 'Hello' }, {}).reasons.uptime));

// ---- swipe helpers ----
check('swipeDirection left', swipeDirection(-120, 0) === -1);
check('swipeDirection right', swipeDirection(120, 5) === 1);
check('swipeDirection ignores short drags', swipeDirection(40, 0) === 0);
check('swipeDirection ignores mostly-vertical drags', swipeDirection(100, 90) === 0 && swipeDirection(0, -100) === 0);
check('drag-end click far from start is a drag click', isDragEndClick(100, 200, 300, 200) === true);
check('tap click near its start is not a drag click', isDragEndClick(100, 200, 103, 202) === false);

console.log(`\n${count - failures}/${count} passed`);
process.exit(failures ? 1 : 0);
