/* Model Router node regression — pure-logic checks on router.js.
   Run: node tests/regression.mjs  (exit 0 = green) */
import R from '../router.js';
import O from '../orchestrate.js';
import J from '../jobs.js';
import U from '../usage.js';
import { readFileSync } from 'node:fs';
const { route, routeModel, score, MODELS, PRICING, getModel, estimateCost, estimateLatency, estimateTokens, freeLimitText, roleBonus, ROLE_BONUS, swipeDirection, isDragEndClick } = R;
const { WORKFLOW_TEMPLATES, getTemplate, buildCustomChain, previewWorkflow, runWorkflow, runTask, workflowTotals, exportLogJSON, formatLogText, truncateAtWord } = O;
const { createUsageStore, getUsageMap, recordUse, resetUsage, remainingFor, usageRows, dayKeyFor } = U;
const { memoryStorage, normalizeJob, readJobs, writeJobs, addJob, clearJobs, jobTotals, migrateLegacyHistory } = J;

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
check('translate chain puts verified ERNIE second (Dec 5 live test: 6/6 clean)',
  tr.fallbackChain[1] === 'baidu/ernie-5.5-flash-preview:free', tr.fallbackChain.join(' → '));
check('ERNIE carries the 1,000/day OpenRouter cap (UTC day)',
  getModel('baidu/ernie-5.5-flash-preview:free')?.freeLimits?.rpd === 1000
  && getModel('baidu/ernie-5.5-flash-preview:free')?.freeLimits?.reset === 'daily');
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

// ---- orchestration: templates ----
check('orchestrate: 4 templates (translate-doc, make-ad, research-brief, custom)',
  WORKFLOW_TEMPLATES.length === 4 && ['translate-doc', 'make-ad', 'research-brief', 'custom'].every((id) => getTemplate(id)));
check('orchestrate: every template step type is a valid task type',
  WORKFLOW_TEMPLATES.every((t) => t.steps.every((s) =>
    (s.mode === 'branch' && s.options && s.rules) || (s.mode === 'parallel' && Array.isArray(s.legs))
    || ['chat', 'code', 'translate', 'summarise', 'reason', 'image', 'voice'].includes(s.type))));
check('orchestrate: getTemplate unknown returns null', getTemplate('nope') === null);

// ---- orchestration: preview routes each step before the run ----
const pv = previewWorkflow(getTemplate('translate-doc'), {});
check('orchestrate: preview routes all 4 translate-doc steps',
  pv.steps.length === 4 && pv.steps.every((s) => s.model && s.reasons && s.costEstimate && s.latencyEstimate));
check('orchestrate: preview translate step rides the Groq path',
  pv.steps.find((s) => s.id === 'translate').model === 'gpt-oss-120b');
check('orchestrate: preview reasons cover all four dimensions per step',
  pv.steps.every((s) => ['uptime', 'cost', 'quality', 'type'].every((k) => typeof s.reasons[k] === 'string')));
check('orchestrate: preview receipt names the fallback chain',
  pv.steps.every((s) => /Fallback chain/.test(s.receipt)));
const pvAd = previewWorkflow(getTemplate('make-ad'), {});
check('orchestrate: make-ad image step is parallel with cheap + quality legs',
  pvAd.steps.find((s) => s.id === 'image').mode === 'parallel'
  && pvAd.steps.find((s) => s.id === 'image').legs.map((l) => l.model).includes('flux-schnell')
  && pvAd.steps.find((s) => s.id === 'image').legs.map((l) => l.model).includes('gemini-2.5-flash-image'));
check('orchestrate: make-ad voiceover routes to Google TTS (cheap path)',
  pvAd.steps.find((s) => s.id === 'voiceover').model === 'google-tts-standard');
const pvRb = previewWorkflow(getTemplate('research-brief'), {});
check('orchestrate: research-brief has a branch step with a default path',
  pvRb.steps.find((s) => s.mode === 'branch')?.defaultGoto === 'summarise-short');
check('orchestrate: preview with groq down re-routes the translate step',
  previewWorkflow(getTemplate('translate-doc'), { health: { groq: 'down' } }).steps.find((s) => s.id === 'translate').model !== 'gpt-oss-120b');
check('orchestrate: preview chained steps show real token estimates from the input, never "~0 in"',
  (() => {
    const tokenSteps = pv.steps.filter((s) => (s.costEstimate?.note || '').includes('tokens'));
    return tokenSteps.length > 0
      && tokenSteps.every((s) => /~[1-9]\d* in \/ ~[1-9]\d* out tokens/.test(s.costEstimate.note));
  })(),
  pv.steps.map((s) => s.costEstimate?.note).join(' | '));
check('orchestrate: preview estimates scale with the input text',
  previewWorkflow(getTemplate('translate-doc'), { input: 'x'.repeat(400) }).steps
    .find((s) => s.id === 'translate').costEstimate.note.includes('~100 in'));
// ---- orchestration: word-boundary truncation (simulated outputs) ----
check('orchestrate: truncateAtWord cuts at a word boundary, never mid-word',
  truncateAtWord('one two three four five six seven eight', 20) === 'one two three four…'
  && truncateAtWord('short text', 80) === 'short text'
  && truncateAtWord('Simulated voiceover text that keeps going', 10) === 'Simulated…');
check('orchestrate: truncateAtWord leaves short text untouched and handles one long word',
  truncateAtWord('a'.repeat(100), 10) === 'a'.repeat(10) + '…'
  && truncateAtWord('', 80) === '');
check('orchestrate: preview never routes a paid model by default',
  [pv, pvAd, pvRb].every((p) => p.steps.every((s) => (s.legs || [s]).every((x) => !x.model || !getModel(x.model).paid))));

// ---- orchestration: simulated runs ----
const runDoc = await runWorkflow(getTemplate('translate-doc'), { fast: true });
check('orchestrate: simulated translate-doc run completes',
  runDoc.status === 'completed' && runDoc.steps.length === 4 && runDoc.simulated === true);
check('orchestrate: every step carries its own receipt, cost and latency',
  runDoc.steps.every((s) => s.receipt && typeof s.costUsd === 'number' && typeof s.latencyMs === 'number' && s.model));
check('orchestrate: step output feeds the next step (translate sees the input text)',
  runDoc.steps.find((s) => s.id === 'translate').output.includes('Good morning'));
check('orchestrate: totals add up (cost + latency)',
  // Totals cost is rounded to 6 decimals in the log, so allow 1e-6.
  Math.abs(runDoc.totals.costUsd - runDoc.steps.reduce((a, s) => a + (s.costUsd || 0), 0)) < 1e-6
  && runDoc.totals.latencyMs === runDoc.steps.reduce((a, s) => a + (s.latencyMs || 0), 0));
check('orchestrate: run log has started/finished timestamps',
  runDoc.startedAt && runDoc.finishedAt && runDoc.startedAt <= runDoc.finishedAt);
const runAd = await runWorkflow(getTemplate('make-ad'), { fast: true });
check('orchestrate: simulated make-ad run completes with a merged parallel step',
  runAd.status === 'completed' && runAd.steps.find((s) => s.id === 'image').status === 'completed'
  && runAd.steps.find((s) => s.id === 'image').legs.length === 2
  && /Compared 2 models/.test(runAd.steps.find((s) => s.id === 'image').note));
check('orchestrate: parallel merge keeps the best-quality leg (Nano Banana)',
  runAd.steps.find((s) => s.id === 'image').model === 'gemini-2.5-flash-image');
check('orchestrate: make-ad voiceover is a TTS step with a simulated voiceover',
  /Simulated voiceover/.test(runAd.steps.find((s) => s.id === 'voiceover').output));
check('orchestrate: simulated chained outputs never cut a word in half (UAT symptoms)',
  !runAd.steps.find((s) => s.id === 'voiceover').output.includes('"Simulat"')
  && !runAd.steps.find((s) => s.id === 'image').output.includes(' fr would appear'),
  runAd.steps.find((s) => s.id === 'voiceover').output);
const runRbShort = await runWorkflow(getTemplate('research-brief'), { fast: true });
check('orchestrate: research-brief short input takes the short-summary path',
  runRbShort.status === 'completed'
  && runRbShort.steps.find((s) => s.id === 'summarise-short').status === 'completed'
  && runRbShort.steps.find((s) => s.id === 'summarise-long').status === 'skipped');
const runRbLong = await runWorkflow(getTemplate('research-brief'), { fast: true, input: 'x'.repeat(200) });
check('orchestrate: research-brief long input takes the long-summary path',
  runRbLong.steps.find((s) => s.id === 'summarise-long').status === 'completed'
  && runRbLong.steps.find((s) => s.id === 'summarise-short').status === 'skipped');
check('orchestrate: branch step is logged with the rule outcome',
  /Rule matched|No rule matched/.test(runRbLong.steps.find((s) => s.mode === 'branch').note));

// ---- orchestration: per-step fallback ----
const runFb = await runWorkflow(getTemplate('translate-doc'), { fast: true, simulateFailures: { translate: 1 } });
check('orchestrate: a failing primary falls back to the next model in the chain',
  runFb.status === 'completed' && runFb.steps.find((s) => s.id === 'translate').status === 'completed'
  && runFb.steps.find((s) => s.id === 'translate').model !== 'gpt-oss-120b'
  && runFb.steps.find((s) => s.id === 'translate').fallback.tried.includes('gpt-oss-120b'));
check('orchestrate: the fallback note names the failure and the takeover',
  /took over after 1 failure/.test(runFb.steps.find((s) => s.id === 'translate').fallback.note));
const runAllFail = await runWorkflow(getTemplate('translate-doc'), { fast: true, simulateFailures: { extract: 99 } });
check('orchestrate: a step whose whole chain fails stops the workflow with a plain note',
  runAllFail.status === 'failed' && runAllFail.steps[0].status === 'failed' && /Every model in the chain failed/.test(runAllFail.steps[0].note));

// ---- orchestration: custom chain ----
const custom = buildCustomChain([{ type: 'chat' }, { type: 'summarise' }]);
check('orchestrate: custom chain builds from task types', custom.id === 'custom' && custom.steps.length === 2
  && custom.steps[0].inputFrom === 'input' && custom.steps[1].inputFrom === 'prev');
const runCustom = await runWorkflow(custom, { input: 'Hello world', fast: true });
check('orchestrate: custom chain runs simulated end to end',
  runCustom.status === 'completed' && runCustom.steps.length === 2);
let threw = false;
try { buildCustomChain([]); } catch { threw = true; }
check('orchestrate: empty custom chain throws', threw);
threw = false;
try { buildCustomChain([{ type: 'dance' }]); } catch { threw = true; }
check('orchestrate: unknown task type in a custom chain throws', threw);
check('orchestrate: custom voice step defaults to STT',
  buildCustomChain([{ type: 'voice' }]).steps[0].needs === 'stt'
  && buildCustomChain([{ type: 'voice', needs: 'tts' }]).steps[0].needs === 'tts');

// ---- runTask: a single call IS a one-step workflow (unified engine) ----
const one = await runTask({ type: 'translate', prompt: 'Hello', targetLanguage: 'Spanish' }, { fast: true });
check('runTask: single translate completes as a one-step workflow',
  one.status === 'completed' && one.kind === 'single' && one.steps.length === 1 && one.simulated === true);
check('runTask: single translate rides the Groq path', one.steps[0].model === 'gpt-oss-120b', one.steps[0].model);
check('runTask: log shape matches runWorkflow (steps, totals, timestamps)',
  one.totals && typeof one.totals.costUsd === 'number' && one.startedAt && one.finishedAt
  && Math.abs(one.totals.costUsd - one.steps[0].costUsd) < 1e-6);
check('runTask: step carries its own receipt + cost + latency',
  one.steps[0].receipt && typeof one.steps[0].costUsd === 'number' && typeof one.steps[0].latencyMs === 'number');
check('runTask: keeps the task on the log', one.task?.type === 'translate' && one.task?.targetLanguage === 'Spanish');
check('runTask: unknown type falls back to chat, not a crash',
  (await runTask({ type: 'dance', prompt: 'hi' }, { fast: true })).status === 'completed');
const oneOver = await runTask({ type: 'translate', prompt: 'Hello', targetLanguage: 'Spanish' }, { fast: true, override: 'gemini-2.5-flash-lite' });
check('runTask: override forces the pick and notes it in the receipt',
  oneOver.steps[0].model === 'gemini-2.5-flash-lite' && /Overridden by you/.test(oneOver.steps[0].receipt));
const oneFb = await runTask({ type: 'translate', prompt: 'Hello' }, { fast: true, simulateFailures: { 'step-1': 1 } });
check('runTask: a failing primary falls back within the single step',
  oneFb.status === 'completed' && oneFb.steps[0].model !== 'gpt-oss-120b' && oneFb.steps[0].fallback.tried.includes('gpt-oss-120b'));
let attempts = [];
await runTask({ type: 'translate', prompt: 'Hello' }, { fast: true, simulateFailures: { 'step-1': 1 }, onAttempt: (a) => attempts.push(a) });
check('runTask: onAttempt fires on each handover with the failed model',
  attempts.length === 1 && attempts[0].model?.id === 'gpt-oss-120b', JSON.stringify(attempts.map((a) => a.model?.id)));
const oneFail = await runTask({ type: 'translate', prompt: 'Hello' }, { fast: true, simulateFailures: { 'step-1': 99 } });
check('runTask: whole-chain failure is a plain single-call note (no "next step" sentence)',
  oneFail.status === 'failed' && /Every model in the chain failed/.test(oneFail.steps[0].note) && !/next step/.test(oneFail.steps[0].note), oneFail.steps[0].note);
check('runTask: a routeOverride runs exactly the route handed over',
  (await runTask({ type: 'translate', prompt: 'Hello' }, { fast: true, routeOverride: routeModel('gemini-2.5-flash-lite', { type: 'translate', prompt: 'Hello' }, {}) })).steps[0].model === 'gemini-2.5-flash-lite');
check('runTask: routeOverride is ignored for multi-step workflows (per-step routing wins)',
  (await runWorkflow(getTemplate('translate-doc'), { fast: true, routeOverride: routeModel('gemini-2.5-flash-lite', { type: 'translate', prompt: 'Hello' }, {}) })).steps.find((s) => s.id === 'translate').model === 'gpt-oss-120b');

// ---- jobs: one shared record for single calls + workflows ----
const mem = memoryStorage();
check('jobs: empty store reads []', readJobs(mem).length === 0);
const j1 = addJob(mem, one);
check('jobs: addJob normalises a single log to kind single',
  j1.kind === 'single' && j1.models.includes('gpt-oss-120b') && j1.name === 'Single translate call');
const j2 = addJob(mem, runDoc);
check('jobs: addJob normalises a workflow log to kind workflow',
  j2.kind === 'workflow' && j2.name === 'Translate a document' && j2.stepsRun === 4);
check('jobs: newest first', readJobs(mem)[0].id === j2.id);
check('jobs: cost/latency mirror the log totals',
  Math.abs(readJobs(mem)[0].costUsd - runDoc.totals.costUsd) < 1e-6 && readJobs(mem)[0].latencyMs === runDoc.totals.latencyMs);
check('jobs: the full log rides along, so a row links back to its receipt',
  readJobs(mem)[0].log.steps[0].receipt && /Fallback chain/.test(readJobs(mem)[0].log.steps[0].receipt));
const jAd = addJob(mem, runAd);
check('jobs: parallel legs all count in the models list',
  jAd.models.includes('flux-schnell') && jAd.models.includes('gemini-2.5-flash-image'));
const tot = jobTotals(readJobs(mem));
check('jobs: totals roll up runs + cost + latency',
  tot.runs === 3 && tot.singles === 1 && tot.workflows === 2 && tot.costUsd > 0, JSON.stringify(tot));
check('jobs: clearJobs("single") removes only singles',
  clearJobs(mem, 'single') === 1 && readJobs(mem).length === 2 && readJobs(mem).every((j) => j.kind === 'workflow'));
check('jobs: clearJobs() empties the record', clearJobs(mem) === 2 && readJobs(mem).length === 0);
const mem2 = memoryStorage();
mem2.setItem('model-router-history', JSON.stringify([{ type: 'translate', model: 'Groq gpt-oss-120b', cost: '$0.00 — free tier', latencyMs: 450, fallback: false, simulated: true, at: '2026-12-05T10:00:00.000Z' }]));
check('jobs: legacy history migrates to single-kind jobs', migrateLegacyHistory(mem2) === 1);
const migrated = readJobs(mem2)[0];
check('jobs: migrated job keeps the model label + cost + latency',
  migrated.kind === 'single' && migrated.models.includes('Groq gpt-oss-120b') && migrated.latencyMs === 450);
check('jobs: migration removes the legacy key', mem2.getItem('model-router-history') === null);
check('jobs: migration is a no-op when there is nothing to move', migrateLegacyHistory(mem2) === 0);
const mem4 = memoryStorage();
mem4.setItem('model-router-history', JSON.stringify([null, 'junk', 42,
  { type: 'translate', model: 'Groq gpt-oss-120b', costUsd: 0.00001, latencyMs: 450, fallback: false, simulated: true, at: '2026-12-05T10:00:00.000Z' }]));
check('jobs: migration skips corrupt legacy entries and still migrates the good ones', migrateLegacyHistory(mem4) === 1);
check('jobs: migration with corrupt entries still removes the legacy key', mem4.getItem('model-router-history') === null && readJobs(mem4).length === 1
  && readJobs(mem4)[0].models.includes('Groq gpt-oss-120b'));
const mem5 = memoryStorage();
mem5.setItem('model-router-history', JSON.stringify([null, 'junk']));
check('jobs: all-corrupt legacy history migrates 0 and still clears the key', migrateLegacyHistory(mem5) === 0 && mem5.getItem('model-router-history') === null);
const mem3 = memoryStorage();
for (let i = 0; i < 55; i++) addJob(mem3, { ...one, id: `wf-cap-${i}` });
check('jobs: store caps at 50 entries', readJobs(mem3).length === 50);
check('jobs: writeJobs/readJobs round-trip the record',
  (() => { const m = memoryStorage(); writeJobs(m, [j1, j2]); return readJobs(m).length === 2 && readJobs(m)[0].id === j1.id; })());

// ---- orchestration: log helpers ----
check('orchestrate: workflowTotals mirrors the log totals',
  workflowTotals(runDoc).costUsd === runDoc.totals.costUsd && workflowTotals(runDoc).stepsRun === 4);
check('orchestrate: exportLogJSON parses back to the same run',
  JSON.parse(exportLogJSON(runDoc)).id === runDoc.id);
check('orchestrate: formatLogText names the workflow, the status and the totals',
  /Translate a document/.test(formatLogText(runDoc)) && /SIMULATED/.test(formatLogText(runDoc)) && /Totals:/.test(formatLogText(runDoc)));

// ---- new models (Dec 5 2026): Gemini 3.8 Flash, Nemotron 3 Ultra, Tinsel Alpha ----
check('catalogue has 20 models (16 + 4 new)', MODELS.length === 20, String(MODELS.length));
const gem38 = getModel('gemini-3.8-flash');
check('gemini 3.8 flash: frontier role, 20/day cap, midnight-Pacific reset',
  gem38?.role === 'frontier' && gem38?.freeLimits?.rpd === 20 && gem38?.freeLimits?.rpm === 5
  && gem38?.freeLimits?.tpm === 250000 && gem38?.freeLimits?.reset === 'midnight-pacific'
  && gem38?.quality?.reason === 5 && gem38?.quality?.code === 5, JSON.stringify(gem38?.freeLimits));
check('gemini 3.8 flash: price $0.75 in / $3.75 out, Jan 1 2027 rise in the note',
  gem38?.costInPerM === 0.75 && gem38?.costOutPerM === 3.75 && /Jan 1, 2027/.test(gem38?.note || ''));
const nemo = getModel('nvidia/nemotron-3-ultra-550b-a55b');
check('nemotron 3 ultra: workhorse role, 10,000/day cap, 3 concurrent max',
  nemo?.role === 'workhorse' && nemo?.freeLimits?.rpd === 10000 && nemo?.freeLimits?.rpm === 40
  && nemo?.freeLimits?.concurrent === 3 && nemo?.quality?.code === 5 && nemo?.quality?.reason === 5
  && nemo?.costInPerM === 0 && nemo?.costOutPerM === 0, JSON.stringify(nemo?.freeLimits));
check('nemotron caveats name the evaluation-only trial terms',
  (nemo?.caveats || []).some((c) => /evaluation-only/i.test(c) && /improve models/i.test(c)));
const tinsel = getModel('stealth/tinsel-alpha');
check('tinsel alpha: small-edit role, code-only, no daily cap published',
  tinsel?.role === 'small-edit' && tinsel?.kinds?.length === 1 && tinsel?.kinds[0] === 'code'
  && tinsel?.quality?.code === 4 && tinsel?.freeLimits?.rpd == null
  && /No published daily limit/.test(tinsel?.freeLimits?.note || ''));
check('tinsel caveats name no benchmarks, no named lab, no Zero Data Retention',
  (tinsel?.caveats || []).some((c) => /No published benchmarks/i.test(c) && /no Zero Data Retention/i.test(c)));
check('pricing: gemini 3.8 flash 0.75/3.75', PRICING.text['gemini-3.8-flash'].inPerM === 0.75 && PRICING.text['gemini-3.8-flash'].outPerM === 3.75);
check('pricing: nemotron and tinsel $0', PRICING.text['nvidia/nemotron-3-ultra-550b-a55b'].inPerM === 0 && PRICING.text['stealth/tinsel-alpha'].inPerM === 0);
check('freeLimitText gemini names 20/day + midnight Pacific', /20 requests\/day/.test(freeLimitText(gem38)) && /midnight Pacific/.test(freeLimitText(gem38)), freeLimitText(gem38));
check('freeLimitText nemotron names 10,000/day + 3 concurrent', /10,000 requests\/day/.test(freeLimitText(nemo)) && /max 3 concurrent/.test(freeLimitText(nemo)), freeLimitText(nemo));
check('freeLimitText tinsel says no published daily limit', /No published daily limit/.test(freeLimitText(tinsel)), freeLimitText(tinsel));
check('freeLimitText is null for a model with no freeLimits', freeLimitText(getModel('gpt-oss-120b')) === null);

// ---- specialist roles: score() bonuses, plain-task picks unchanged ----
check('score: architecture reason favours the frontier model over groq',
  score(gem38, { type: 'reason', prompt: 'Design the architecture.', architecture: true })
  > score(getModel('gpt-oss-120b'), { type: 'reason', prompt: 'Design the architecture.', architecture: true }));
check('score: bulk code favours the workhorse over groq',
  score(nemo, { type: 'code', prompt: 'Refactor this module.', bulk: true })
  > score(getModel('gpt-oss-120b'), { type: 'code', prompt: 'Refactor this module.', bulk: true }));
check('score: small-edit code favours tinsel over groq',
  score(tinsel, { type: 'code', prompt: 'Fix the off-by-one.', smallEdit: true })
  > score(getModel('gpt-oss-120b'), { type: 'code', prompt: 'Fix the off-by-one.', smallEdit: true }));
check('score: tinsel without the small-edit flag scores -Infinity',
  score(tinsel, { type: 'code', prompt: 'Fix the off-by-one.' }) === -Infinity);
check('score: role bonus is 0 with no task option (plain picks unchanged)',
  roleBonus(gem38, { type: 'reason', prompt: 'x' }) === 0 && roleBonus(nemo, { type: 'code', prompt: 'x' }) === 0
  && roleBonus(tinsel, { type: 'code', prompt: 'x' }) === 0 && ROLE_BONUS === 0.20);
check('route: architecture reason picks gemini 3.8 flash',
  route({ type: 'reason', prompt: 'Design the system architecture.', architecture: true }, {}).model === 'gemini-3.8-flash');
check('route: bulk code picks nemotron',
  route({ type: 'code', prompt: 'Refactor this module.', bulk: true }, {}).model === 'nvidia/nemotron-3-ultra-550b-a55b');
check('route: small-edit code picks tinsel',
  route({ type: 'code', prompt: 'Fix the off-by-one.', smallEdit: true }, {}).model === 'stealth/tinsel-alpha');
const reasonPlain = route({ type: 'reason', prompt: 'Why is the sky blue?' }, {});
check('route: plain reason never picks tinsel and its chain excludes it',
  reasonPlain.model !== 'stealth/tinsel-alpha' && !reasonPlain.fallbackChain.includes('stealth/tinsel-alpha'));
const planning = route({ type: 'reason', prompt: 'Plan the migration.', smallEdit: true }, {});
check('route: planning (reason, even with smallEdit) never picks tinsel',
  planning.model === 'gpt-oss-120b' && !planning.fallbackChain.includes('stealth/tinsel-alpha'), planning.model);

// ---- free-tier caps wired into routing ----
const cap20 = route({ type: 'reason', prompt: 'Design the system architecture.', architecture: true, bulk: true }, { usage: { 'gemini-3.8-flash': 20 } });
check('route: gemini cap exhausted (20/20) reroutes to nemotron',
  cap20.model === 'nvidia/nemotron-3-ultra-550b-a55b', cap20.model);
check('route: exhausted-cap reason names the cap (20/day) and the reset',
  /Gemini 3\.8 Flash/.test(cap20.reasons.cost) && /20 requests\/day/.test(cap20.reasons.cost) && /midnight Pacific/.test(cap20.reasons.cost), cap20.reasons.cost);
check('route: exhausted-cap result reports skippedCaps and the chain excludes gemini',
  cap20.skippedCaps?.some((c) => c.model === 'gemini-3.8-flash' && c.cap === 20 && c.used === 20)
  && !cap20.fallbackChain.includes('gemini-3.8-flash'));
check('route: gemini cap at 19/20 still picks gemini',
  route({ type: 'reason', prompt: 'Design the system architecture.', architecture: true, bulk: true }, { usage: { 'gemini-3.8-flash': 19 } }).model === 'gemini-3.8-flash');
const nemoCap = route({ type: 'code', prompt: 'Refactor this module.', bulk: true }, { usage: { 'nvidia/nemotron-3-ultra-550b-a55b': 10000 } });
check('route: nemotron cap exhausted (10,000/10,000) reroutes to groq with the cap named',
  nemoCap.model === 'gpt-oss-120b' && /Nemotron 3 Ultra/.test(nemoCap.reasons.cost) && /10,000 requests\/day/.test(nemoCap.reasons.cost), nemoCap.reasons.cost);
check('routeModel: tinsel refused for a reason task', routeModel('stealth/tinsel-alpha', { type: 'reason', prompt: 'Plan it.' }, {}) === null);
check('routeModel: tinsel accepted for a small-edit code task',
  routeModel('stealth/tinsel-alpha', { type: 'code', prompt: 'Fix the typo.', smallEdit: true }, {})?.model === 'stealth/tinsel-alpha');
check('routeModel: gemini refused when its allowance is used up',
  routeModel('gemini-3.8-flash', { type: 'reason', prompt: 'Design.', architecture: true }, { usage: { 'gemini-3.8-flash': 20 } }) === null);

// ---- usage.js: browser-side per-model per-day counters ----
const ustore = createUsageStore(null);
check('usage: fresh store maps capped models to 0 used',
  JSON.stringify(getUsageMap(ustore)) === JSON.stringify({ 'baidu/ernie-5.5-flash-preview:free': 0, 'gemini-3.8-flash': 0, 'nvidia/nemotron-3-ultra-550b-a55b': 0 }));
check('usage: recordUse increments and remaining drops',
  recordUse(ustore, 'gemini-3.8-flash') === 1 && recordUse(ustore, 'gemini-3.8-flash') === 2
  && getUsageMap(ustore)['gemini-3.8-flash'] === 2 && remainingFor(gem38, 2) === 18);
check('usage: recordUse is a no-op for an uncapped model',
  recordUse(ustore, 'gpt-oss-120b') === 0 && getUsageMap(ustore)['gpt-oss-120b'] === undefined);
check('usage: resetUsage clears the counters',
  (() => { resetUsage(ustore); return getUsageMap(ustore)['gemini-3.8-flash'] === 0; })());
check('usage: midnight-Pacific day differs from the UTC day at 02:00Z',
  dayKeyFor('midnight-pacific', new Date('2026-12-05T02:00:00Z')) === '2026-12-04'
  && dayKeyFor('daily', new Date('2026-12-05T02:00:00Z')) === '2026-12-05');
check('usage: usageRows lists the 4 capped models with remaining allowance',
  (() => { const rows = usageRows(ustore); return rows.length === 4 && rows.every((r) => r.label && typeof r.remaining === 'number' || r.remaining === null) && rows.find((r) => r.id === 'gemini-3.8-flash')?.remaining === 20 && rows.find((r) => r.id === 'baidu/ernie-5.5-flash-preview:free')?.remaining === 1000; })(),
  JSON.stringify(usageRows(ustore).map((r) => [r.id, r.remaining])));
const corruptStore = createUsageStore({ getItem: () => '{not json', setItem: () => {}, removeItem: () => {} });
check('usage: corrupt stored JSON starts clean instead of throwing',
  getUsageMap(corruptStore)['gemini-3.8-flash'] === 0);

// ---- orchestration honours caps + specialist roles per step ----
const oneSmall = await runTask({ type: 'code', prompt: 'Fix the off-by-one.', smallEdit: true }, { fast: true });
check('runTask: small-edit code step runs on tinsel', oneSmall.steps[0].model === 'stealth/tinsel-alpha', oneSmall.steps[0].model);
const oneCapped = await runTask({ type: 'reason', prompt: 'Design the architecture.', architecture: true, bulk: true }, { fast: true, usage: { 'gemini-3.8-flash': 20 } });
check('runTask: capped gemini reroutes the single step to nemotron', oneCapped.steps[0].model === 'nvidia/nemotron-3-ultra-550b-a55b', oneCapped.steps[0].model);
const archChain = buildCustomChain([{ type: 'reason', label: 'Design', architecture: true, bulk: true }]);
const archPreview = previewWorkflow(archChain, { usage: { 'gemini-3.8-flash': 20 } });
check('orchestrate: preview reroutes an architecture step around the exhausted cap',
  archPreview.steps[0].model === 'nvidia/nemotron-3-ultra-550b-a55b'
  && /20 requests\/day/.test(archPreview.steps[0].reasons.cost || ''), archPreview.steps[0].model);

// ---- hero ring is static (Dec 5 phone bug) ----
// The .anim-ring in the step heroes was an endlessly spinning ring
// identical to a loading spinner, so on an empty Jobs view the user
// read it as "still loading". Same shape and colours, no animation.
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const ringRule = (css.match(/\.anim-ring\s*\{[^}]*\}/) || [''])[0];
check('css: .anim-ring has no animation property', !/animation\s*:/.test(ringRule), ringRule);
check('css: no @keyframes spin rule remains', !/@keyframes\s+spin/.test(css));
check('css: nothing references the spin animation', !/animation:\s*spin/.test(css));
check('css: .anim-ring keeps its shape and colours', /width:\s*42px/.test(ringRule) && /border-radius:\s*50%/.test(ringRule)
  && /border-top-color:\s*transparent/.test(ringRule));

console.log(`\n${count - failures}/${count} passed`);
process.exit(failures ? 1 : 0);
