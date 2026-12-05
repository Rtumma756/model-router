/* Model Router e2e — headless Chromium against a local static server
   (the app is static + /api/health is stubbed by serving the repo root).
   Run: node tests/e2e.spec.mjs  (exit 0 = green)
   Playwright is loaded from the ad-maker node_modules if no local copy
   exists. */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = require('/home/hatch/workspace/ad-maker/node_modules/playwright'));
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.md': 'text/markdown' };

const server = http.createServer((req, res) => {
  if (req.url === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      checkedAt: new Date().toISOString(),
      providers: [
        { id: 'gemini', label: 'Google Gemini', status: 'up', httpStatus: 401 },
        { id: 'groq', label: 'Groq', status: 'up', httpStatus: 401 },
        { id: 'openrouter', label: 'OpenRouter', status: 'up', httpStatus: 200 },
        { id: 'mistral', label: 'Mistral', status: 'up', httpStatus: 401 },
        { id: 'fal', label: 'fal.ai (FLUX)', status: 'up', httpStatus: 200 },
        { id: 'google-tts', label: 'Google Cloud TTS', status: 'up', httpStatus: 401 },
        { id: 'openai', label: 'OpenAI', status: 'up', httpStatus: 401 },
        { id: 'anthropic', label: 'Anthropic', status: 'up', httpStatus: 401 },
        { id: 'elevenlabs', label: 'ElevenLabs', status: 'up', httpStatus: 401 },
      ],
    }));
    return;
  }
  const p = path.join(ROOT, req.url === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

let failures = 0, count = 0;
function check(name, ok, extra = '') {
  count++;
  console.log((ok ? '  PASS ' : '  FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!ok) failures++;
}

const browser = await chromium.launch({ channel: 'chromium' });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  // External background images need egress (proxy relay); in this local
  // run they fail to load and the gradient fallback covers the step hero.
  // Resource-load failures are not app errors — only real JS errors count.
  if (m.text().startsWith('Failed to load resource')) return;
  errors.push('console: ' + m.text());
});
try {
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  check('home renders: title + 3 steps', await page.locator('text=Model Router').first().isVisible()
    && (await page.locator('.step-dot').count()) === 3);
  check('7 task-type chips', (await page.locator('#type-row .chip').count()) === 7);
  // Dec 5 boot-chip fix: chip and state agree — Translate is selected on
  // a fresh load, matching state.type 'translate' and the sample prompt
  // (v1 selected the Chat chip while the state was translate).
  check('fresh load selects the Translate chip (chip and state agree)', await page.locator('#type-row [data-type="translate"]').evaluate((el) => el.classList.contains('selected')));
  check('fresh load prompt is the translate sample', (await page.locator('#f-prompt').inputValue()) === 'Translate "Good morning, how are you?" into Spanish.');
  // Dec 5 stale-version banner: on a dev build the meta carries the
  // __BUILD_SHA__ placeholder, so the check stays off and the banner
  // never shows.
  check('stale-version banner stays hidden on a dev build (placeholder SHA)', await page.locator('#version-banner').isHidden());
  check('fresh load shows the target-language picker', await page.locator('#lang-row').isVisible());
  check('health dots render (6 providers)', (await page.locator('#health-dots .dot').count()) === 6);
  check('health shows up dots', (await page.locator('#health-dots .dot.up').count()) >= 1);
  check('no overflow at 390px on step 1', await page.evaluate(() => document.documentElement.scrollWidth <= 390));
  check('sample strip reveals sample text', await page.evaluate(async () => {
    document.querySelector('#btn-sample').click(); return !document.querySelector('#sample-text').classList.contains('hidden');
  }));

  // Step 2: route with NO key entered.
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(500);
  check('step 2 shows a pick with no key', (await page.locator('#route-model').textContent()).includes('gpt-oss-120b'));
  check('four reasons render', (await page.locator('#route-reasons .reason').count()) === 4);
  const reasons = await page.locator('#route-reasons').textContent();
  check('reasons cover uptime/cost/quality/type', /Uptime/i.test(reasons) && /Cost/i.test(reasons) && /Quality/i.test(reasons) && /Type of work/i.test(reasons));
  check('receipt present with fallback chain', (await page.locator('#route-receipt').textContent()).includes('Fallback chain'));
  check('cost + latency + quality shown', (await page.locator('#route-cost').textContent()).length > 1
    && (await page.locator('#route-latency').textContent()).length > 1
    && (await page.locator('#route-quality').textContent()).length > 1);
  check('price table lists verified prices', (await page.locator('#price-table').textContent()).includes('$0.003')
    && (await page.locator('#price-table').textContent()).includes('Mar 15, 2027'));
  check('alternates render', (await page.locator('#alternates .alt').count()) >= 1);
  check('no overflow at 390px on step 2', await page.evaluate(() => document.documentElement.scrollWidth <= 390));

  // Override: tap the first alternate.
  const altLabel = await page.locator('#alternates .alt').first().textContent();
  await page.locator('#alternates [data-override]').first().click();
  await page.waitForTimeout(300);
  const newPick = await page.locator('#route-model').textContent();
  check('override swaps the pick', !altLabel.includes(newPick) || newPick.length > 0, `pick=${newPick}`);
  check('override pick is an alternate model', /Gemini|OpenRouter|Mistral/.test(newPick), newPick);
  // All four reasons must re-derive from the NEW pick, never the router's
  // original pick (v1 bug: uptime still said "groq is up" after an
  // override to Gemini). The uptime line names the provider; the other
  // three name the model label.
  const pickLabel = newPick.trim();
  const pickProvider = (await page.locator('#route-provider').textContent()).split('·')[0].trim();
  const reasonTexts = await page.locator('#route-reasons .reason').allTextContents();
  check('override: uptime reason names the new provider, not the old one',
    new RegExp(pickProvider, 'i').test(reasonTexts[0]) && !/groq is up/i.test(reasonTexts[0]), reasonTexts[0]);
  check('override: cost, quality and type reasons name the new pick',
    reasonTexts.slice(1).every((t) => t.includes(pickLabel)), reasonTexts.slice(1).join(' | ').slice(0, 240));
  check('override: receipt notes the override', (await page.locator('#route-receipt').textContent()).includes('Overridden by you'));
  check('no overflow at 390px after override', await page.evaluate(() => document.documentElement.scrollWidth <= 390));

  // Step 3: no-key state + simulated run + history + compare.
  await page.click('[data-goto="3"]');
  await page.waitForTimeout(500);
  check('step 3 shows the run model', (await page.locator('#run-model').textContent()).length > 3);
  check('no-key note is plain', (await page.locator('#run-note').textContent()).includes('No key'));
  await page.click('#btn-simulate');
  await page.waitForTimeout(1800);
  check('simulated run shows a result', await page.locator('#run-result').isVisible()
    && (await page.locator('#run-result').textContent()).length > 10);
  check('simulated run shows measured cost + latency', await page.locator('#run-measured').isVisible()
    && (await page.locator('#run-measured').textContent()).includes('latency'));
  check('history logs the run', (await page.locator('#history-list .hist').count()) === 1);
  check('history entry names cost + latency', (await page.locator('#history-list .hist').first().textContent()).includes('ms'));
  await page.click('#btn-compare');
  await page.waitForTimeout(300);
  check('compare renders two cells', (await page.locator('#compare-out .cmp-cell').count()) === 2);
  check('no overflow at 390px on step 3', await page.evaluate(() => document.documentElement.scrollWidth <= 390));

  // Switch task type: image, cheapest prefer.
  await page.click('.step-dot[data-step="1"]');
  await page.click('#type-row [data-type="image"]');
  await page.fill('#f-prompt', 'A cozy coffee shop at sunrise');
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(400);
  check('image route picks a model', (await page.locator('#route-model').textContent()).includes('Nano Banana'));
  await page.click('.step-dot[data-step="1"]');
  await page.click('#type-row [data-type="voice"]');
  check('voice shows the voice-job picker', await page.locator('#voice-row').isVisible());
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(400);
  check('voice STT routes to Whisper', (await page.locator('#route-model').textContent()).includes('Whisper'));
  // Dec 5 voice-picker fix: the #f-voice-need select was dead in v1
  // (STT worked, TTS unreachable). Choosing TTS must route to a TTS
  // model — Google Cloud TTS first — and the Run step must offer it.
  await page.click('.step-dot[data-step="1"]');
  await page.selectOption('#f-voice-need', 'tts');
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(400);
  check('voice TTS routes to Google Cloud TTS', (await page.locator('#route-model').textContent()).includes('Google Cloud TTS'));
  check('voice TTS type reason says text to speech', (await page.locator('#route-reasons').textContent()).includes('text to speech'));
  await page.click('[data-goto="3"]');
  await page.waitForTimeout(400);
  check('run step offers the TTS model', (await page.locator('#run-model').textContent()).includes('Google Cloud TTS'));

  // Swipe with mouse drag: step 2 -> step 3.
  await page.click('.step-dot[data-step="2"]');
  await page.waitForTimeout(300);
  await page.mouse.move(300, 400);
  await page.mouse.down();
  await page.mouse.move(150, 400, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  check('mouse-drag swipe goes to step 3', await page.locator('#step-3').evaluate((el) => el.classList.contains('active')));
  // Swipe back: drag right.
  await page.mouse.move(100, 400);
  await page.mouse.down();
  await page.mouse.move(280, 400, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  check('mouse-drag swipe back goes to step 2', await page.locator('#step-2').evaluate((el) => el.classList.contains('active')));

  // Keys sheet: open, close, no crash.
  // Bug 5: the header button's visible label must match its aria-label.
  check('header button reads "API keys" on screen and in the accessibility tree',
    (await page.locator('#btn-keys').textContent()).trim() === 'API keys'
    && (await page.locator('#btn-keys').getAttribute('aria-label')) === 'API keys');
  await page.click('#btn-keys');
  await page.waitForTimeout(300);
  check('keys sheet opens with per-provider fields', (await page.locator('#key-fields .key-row').count()) === 6);
  check('keys sheet notes browser-only storage', (await page.locator('#keys-sheet').textContent()).includes('stored only in this browser'));
  await page.click('#btn-close-keys');
  await page.waitForTimeout(200);
  check('keys sheet closes', await page.locator('#keys-sheet').isHidden());

  // Start over: restores the fresh-load state (v1 bug: the task type and
  // prompt stayed as the user left them). At this point the app is on
  // Voice with a coffee-shop prompt and an override was applied earlier.
  await page.click('.step-dot[data-step="3"]');
  await page.waitForTimeout(300);
  await page.click('#btn-start-over');
  await page.waitForTimeout(300);
  check('start over returns to step 1', await page.locator('#step-1').evaluate((el) => el.classList.contains('active')));
  check('start over selects the Translate chip (chip and state agree)', await page.locator('#type-row [data-type="translate"]').evaluate((el) => el.classList.contains('selected')));
  check('start over restores the original sample prompt', (await page.locator('#f-prompt').inputValue()) === 'Translate "Good morning, how are you?" into Spanish.');
  check('start over clears the paid opt-in', !(await page.locator('#f-allow-paid').isChecked()));
  check('start over hides the voice-job picker', await page.locator('#voice-row').isHidden());
  // And the override is gone: the next route is the router's own pick.
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(400);
  check('start over clears the override — route is the router pick again', (await page.locator('#route-model').textContent()).includes('gpt-oss-120b'));
  check('start over: route reasons name the router pick', (await page.locator('#route-reasons').textContent()).includes('gpt-oss-120b'));

  // ---- Workflows mode ----
  await page.click('#mode-workflows');
  await page.waitForTimeout(400);
  check('workflows mode shows the Workflows area and hides the 3 steps',
    await page.locator('#workflows').isVisible() && await page.locator('#steps').isHidden());
  check('workflows mode lists 4 templates', (await page.locator('#wf-templates .chip').count()) === 4);
  check('no overflow at 390px in workflows mode', await page.evaluate(() => document.documentElement.scrollWidth <= 390));
  // Bug 1: opening Custom chain with no steps must show the honest empty
  // state, never the previous template's steps.
  await page.click('#wf-templates [data-wf="custom"]');
  await page.waitForTimeout(300);
  check('custom chain with no steps shows the empty state, not another template\'s steps',
    (await page.locator('#wf-steps').textContent()).includes('No steps yet')
    && (await page.locator('#wf-steps .wf-step').count()) === 0);
  // Each template previews its per-step routed models + reasons BEFORE running.
  const previews = [
    ['translate-doc', 'gpt-oss-120b', 'Translate'],
    ['make-ad', 'Google Cloud TTS', 'Make an ad'],
    ['research-brief', 'Long brief?', 'Research brief'],
  ];
  for (const [id, needle, label] of previews) {
    await page.click(`#wf-templates [data-wf="${id}"]`);
    await page.waitForTimeout(300);
    const stepsText = await page.locator('#wf-steps').textContent();
    check(`workflow preview: ${label} shows per-step routed models`, stepsText.includes(needle), stepsText.slice(0, 200));
    check(`workflow preview: ${label} shows per-step reasons`, /quality|scores \d\/5/.test(stepsText) && stepsText.includes('$'), stepsText.slice(0, 200));
  }
  await page.click('#wf-templates [data-wf="make-ad"]');
  await page.waitForTimeout(300);
  const adSteps = await page.locator('#wf-steps').textContent();
  check('make-ad preview shows the parallel image legs (cheap + quality)',
    adSteps.includes('FLUX.1 schnell') && adSteps.includes('Nano Banana'), adSteps.slice(0, 200));
  // Simulated run of translate-doc: per-step + total cost/latency, run log, export.
  await page.click('#wf-templates [data-wf="translate-doc"]');
  await page.waitForTimeout(300);
  // Bug 3: preview token counts are real estimates from the input text.
  check('workflow preview token counts are real, never "~0 in"',
    !(await page.locator('#wf-steps').textContent()).includes('~0 in'));
  await page.click('#btn-wf-run-sim');
  await page.waitForTimeout(5000);
  check('simulated workflow run completes with 4 per-step results', (await page.locator('#wf-results .wf-step').count()) === 4);
  const wfResults = await page.locator('#wf-results').textContent();
  check('workflow results are labelled simulated', wfResults.includes('simulated'));
  check('workflow results show per-step cost + latency', /\$\d+\.\d+/.test(wfResults) && /ms/.test(wfResults));
  check('workflow totals show cost + latency', (await page.locator('#wf-totals').textContent()).includes('Total cost')
    && (await page.locator('#wf-totals').textContent()).includes('Total latency'));
  const wfLog = await page.locator('#wf-log').textContent();
  check('run log renders as JSON with the workflow id', wfLog.includes('"workflowId": "translate-doc"') && wfLog.includes('"simulated": true'));
  const dlPromise = page.waitForEvent('download', { timeout: 5000 });
  await page.click('#btn-wf-export');
  const dl = await dlPromise;
  check('run log downloads as a JSON file', dl.suggestedFilename().startsWith('workflow-log-') && dl.suggestedFilename().endsWith('.json'), dl.suggestedFilename());
  check('no overflow at 390px after a workflow run', await page.evaluate(() => document.documentElement.scrollWidth <= 390));
  // Bug 2: switching templates clears the previous run's results.
  await page.click('#wf-templates [data-wf="make-ad"]');
  await page.waitForTimeout(300);
  check('switching templates clears the previous run result',
    (await page.locator('#wf-results').textContent()).trim() === ''
    && await page.locator('#wf-totals').isHidden()
    && await page.locator('#wf-log').isHidden()
    && await page.locator('#btn-wf-export').isDisabled());
  // Bug 4 (live UI): run make-ad simulated; chained outputs must end on
  // whole words, never cut mid-word.
  await page.click('#btn-wf-run-sim');
  await page.waitForTimeout(5000);
  const adResults = await page.locator('#wf-results').textContent();
  check('simulated make-ad run completes with 3 steps', (await page.locator('#wf-results .wf-step').count()) === 3);
  check('simulated chained outputs end on whole words, never mid-word',
    !adResults.includes('"Simulat"') && !adResults.includes(' fr would appear'), adResults.slice(0, 400));
  // Custom chain: add 2 steps, use it, run simulated.
  await page.selectOption('#wf-add-type', 'chat');
  await page.click('#btn-wf-add-step');
  await page.selectOption('#wf-add-type', 'summarise');
  await page.click('#btn-wf-add-step');
  await page.waitForTimeout(200);
  check('custom chain builder lists the 2 added steps', (await page.locator('#wf-custom-steps .wf-step').count()) === 2);
  await page.click('#btn-wf-use-custom');
  await page.waitForTimeout(300);
  check('custom chain preview shows its 2 steps', (await page.locator('#wf-steps .wf-step').count()) === 2);
  await page.fill('#wf-input', 'Hello world, this is a test input for the custom chain.');
  await page.click('#btn-wf-run-sim');
  await page.waitForTimeout(3000);
  check('custom chain simulated run completes with 2 steps', (await page.locator('#wf-results .wf-step').count()) === 2
    && (await page.locator('#wf-log').textContent()).includes('"workflowId": "custom"'));
  // ---- Jobs view: one shared record for single calls + workflows ----
  // Runs so far: 1 simulated single (Step 3) + 3 workflow runs
  // (translate-doc, make-ad, custom chain) = 4 jobs.
  await page.click('#mode-jobs');
  await page.waitForTimeout(400);
  check('jobs mode shows the Jobs area and hides the 3 steps',
    await page.locator('#jobs').isVisible() && await page.locator('#steps').isHidden());
  check('hero ring is static — no infinite spin on any .anim-ring',
    await page.evaluate(() => [...document.querySelectorAll('.anim-ring')].length >= 2
      && [...document.querySelectorAll('.anim-ring')].every((el) => {
        const cs = getComputedStyle(el);
        return cs.animationName === 'none' && cs.animationDuration === '0s';
      })));
  check('jobs lists every run — 1 single + 3 workflows', (await page.locator('#jobs-list .job-row').count()) === 4);
  check('jobs summary rolls up runs + cost', (await page.locator('#jobs-summary').textContent()).includes('4 runs'));
  const jobsText = await page.locator('#jobs-list').textContent();
  check('jobs rows show kind + model + cost + latency',
    jobsText.includes('single') && jobsText.includes('workflow') && jobsText.includes('gpt-oss-120b') && jobsText.includes('$') && /ms/.test(jobsText), jobsText.slice(0, 300));
  check('no overflow at 390px in jobs mode', await page.evaluate(() => document.documentElement.scrollWidth <= 390));
  // View log: the newest row (custom chain) shows its full run log.
  await page.locator('#jobs-list [data-view-job]').first().click();
  await page.waitForTimeout(300);
  check('job detail shows the run log JSON', await page.locator('#job-detail').isVisible()
    && (await page.locator('#job-detail-log').textContent()).includes('"workflowId": "custom"'));
  // Reopen the workflow job: back in Workflows mode with its results.
  await page.locator('#jobs-list [data-reopen-job]').first().click();
  await page.waitForTimeout(400);
  check('reopen workflow job shows its results in Workflows mode', await page.locator('#workflows').isVisible()
    && (await page.locator('#wf-results .wf-step').count()) === 2);
  // Reopen the single job (oldest row): back on Step 3 with its result.
  await page.click('#mode-jobs');
  await page.waitForTimeout(300);
  await page.locator('#jobs-list [data-reopen-job]').last().click();
  await page.waitForTimeout(400);
  check('reopen single job shows its result on Step 3', await page.locator('#step-3').isVisible()
    && await page.locator('#run-result').isVisible()
    && (await page.locator('#run-result').textContent()).length > 10);
  // Clearing History removes single jobs from the shared record only.
  await page.click('#btn-clear-history');
  await page.waitForTimeout(300);
  check('clear history empties the Step-3 history list', (await page.locator('#history-list .hist').count()) === 0);
  await page.click('#mode-jobs');
  await page.waitForTimeout(300);
  check('clear history leaves the workflow jobs in Jobs', (await page.locator('#jobs-list .job-row').count()) === 3);
  await page.click('#btn-clear-jobs');
  await page.waitForTimeout(300);
  check('clear all jobs empties the Jobs view', (await page.locator('#jobs-list .job-row').count()) === 0
    && (await page.locator('#jobs-summary').textContent()).includes('No runs yet'));
  // Back to Single route: the 3-step flow is intact (mode switch keeps
  // the step you were on, so go back to step 1 first).
  await page.click('#mode-route');
  await page.waitForTimeout(300);
  await page.click('.step-dot[data-step="1"]');
  await page.waitForTimeout(300);
  check('back to single route shows step 1 with the Translate chip', await page.locator('#step-1').isVisible()
    && await page.locator('#type-row [data-type="translate"]').evaluate((el) => el.classList.contains('selected')));
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(400);
  check('3-step flow still routes Translate → Groq after workflows', (await page.locator('#route-model').textContent()).includes('gpt-oss-120b'));

  // ---- Free-tier limits + specialist roles (Dec 5) ----
  // The usage table on Step 2 lists the three new models with their
  // limits and caveats; "+1 use" drives a cap to its edge in the demo.
  const usageText = await page.locator('#usage-table').textContent();
  check('usage table lists the three new models with limits + caveats',
    usageText.includes('Gemini 3.8 Flash') && usageText.includes('20 requests/day')
    && usageText.includes('Nemotron 3 Ultra') && usageText.includes('10,000 requests/day')
    && usageText.includes('Tinsel Alpha') && usageText.includes('No published daily limit')
    && usageText.includes('evaluation-only') && usageText.includes('no Zero Data Retention')
    && usageText.includes('20 of 20 left today'), usageText.slice(0, 400));
  check('price table lists the three new models',
    (await page.locator('#price-table').textContent()).includes('Gemini 3.8 Flash')
    && (await page.locator('#price-table').textContent()).includes('Nemotron 3 Ultra')
    && (await page.locator('#price-table').textContent()).includes('Tinsel Alpha'));
  // Architecture / deep reasoning routes to Gemini 3.8 Flash.
  await page.click('.step-dot[data-step="1"]');
  await page.click('#type-row [data-type="reason"]');
  await page.fill('#f-prompt', 'Design the system architecture for a multi-tenant billing service.');
  await page.check('#f-architecture');
  await page.check('#f-bulk'); // bulk too: Nemotron is the workhorse the cap falls back to
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(400);
  check('architecture reason routes to Gemini 3.8 Flash', (await page.locator('#route-model').textContent()).includes('Gemini 3.8 Flash'));
  check('architecture cost reason admits the frontier pick costs more', (await page.locator('#route-reasons').textContent()).includes('outranks price'));
  // Drive Gemini's 20/day allowance to its edge with +1 use, then the
  // route must skip it, name the cap, and fall to Nemotron.
  await page.evaluate(() => {
    for (let i = 0; i < 20; i++) document.querySelector('[data-add-use="gemini-3.8-flash"]').click();
  });
  await page.waitForTimeout(400);
  check('exhausted Gemini allowance reroutes to Nemotron', (await page.locator('#route-model').textContent()).includes('Nemotron 3 Ultra'));
  check('exhausted-cap reason names the 20/day cap + midnight Pacific reset',
    (await page.locator('#route-reasons').textContent()).includes('20 requests/day')
    && (await page.locator('#route-reasons').textContent()).includes('midnight Pacific'));
  check('exhausted-cap chain excludes Gemini', !(await page.locator('#route-chain').textContent()).includes('Gemini 3.8 Flash'));
  check('usage table shows 0 left for Gemini at the cap', (await page.locator('#usage-table').textContent()).includes('0 left today'));
  // Reset restores the allowance — Gemini is the pick again.
  await page.click('#btn-reset-usage');
  await page.waitForTimeout(400);
  check('reset demo usage restores Gemini as the architecture pick', (await page.locator('#route-model').textContent()).includes('Gemini 3.8 Flash'));
  check('reset demo usage restores 20 left', (await page.locator('#usage-table').textContent()).includes('20 of 20 left today'));
  // Small-edit code routes to Tinsel (architecture off first — a
  // frontier pick would outrank the small model otherwise).
  await page.click('.step-dot[data-step="1"]');
  await page.click('#type-row [data-type="code"]');
  await page.uncheck('#f-architecture');
  await page.uncheck('#f-bulk');
  await page.fill('#f-prompt', 'Fix the off-by-one error in the loop.');
  await page.check('#f-small-edit');
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(400);
  check('small-edit code routes to Tinsel Alpha', (await page.locator('#route-model').textContent()).includes('Tinsel Alpha'));
  // A reason task never picks Tinsel, even with the small-edit flag on
  // (switching to Reason clears the flag — planning is not a small edit).
  await page.click('.step-dot[data-step="1"]');
  await page.click('#type-row [data-type="reason"]');
  await page.fill('#f-prompt', 'Plan the migration to the new billing system.');
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(400);
  check('planning never picks Tinsel', !(await page.locator('#route-model').textContent()).includes('Tinsel')
    && !(await page.locator('#route-chain').textContent()).includes('Tinsel'));
  // Bulk code routes to the Nemotron workhorse.
  await page.click('.step-dot[data-step="1"]');
  await page.click('#type-row [data-type="code"]');
  await page.fill('#f-prompt', 'Refactor this module into smaller functions.');
  await page.check('#f-bulk');
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(400);
  check('bulk code routes to Nemotron 3 Ultra', (await page.locator('#route-model').textContent()).includes('Nemotron 3 Ultra'));
  // Compare selects list the new models for code work.
  await page.click('[data-goto="3"]');
  await page.waitForTimeout(400);
  const cmpOpts = await page.locator('#cmp-a option').allTextContents();
  check('compare lists the three new models for code',
    cmpOpts.some((t) => t.includes('Gemini 3.8 Flash')) && cmpOpts.some((t) => t.includes('Nemotron 3 Ultra')) && cmpOpts.some((t) => t.includes('Tinsel Alpha')),
    cmpOpts.join(' | '));
  check('no overflow at 390px on step 2 with the usage table', await page.evaluate(async () => {
    await document.querySelector('.step-dot[data-step="2"]').click();
    return document.documentElement.scrollWidth <= 390;
  }));
  // Back to the plain Translate route for the Scenarios section.
  await page.click('.step-dot[data-step="1"]');
  await page.click('#type-row [data-type="translate"]');
  await page.waitForTimeout(300);
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(400);
  check('3-step flow still routes Translate → Groq after the limits checks', (await page.locator('#route-model').textContent()).includes('gpt-oss-120b'));

  // ---- Scenarios mode: the routing test battery (Dec 5) ----
  // One tap runs all 43 scenarios, simulated only — and must NOT write
  // jobs into the Jobs view (jobs were cleared above; they stay empty).
  check('four mode chips now: Single route · Workflows · Jobs · Scenarios', (await page.locator('.mode-switch .chip').count()) === 4);
  await page.click('#mode-scenarios');
  await page.waitForTimeout(400);
  check('scenarios mode shows the Scenarios area and hides the 3 steps',
    await page.locator('#scenarios').isVisible() && await page.locator('#steps').isHidden());
  check('scenarios status explains simulated-only, no jobs written',
    (await page.locator('#scenarios-status').textContent()).includes('Simulated only'));
  check('no overflow at 390px in scenarios mode', await page.evaluate(() => document.documentElement.scrollWidth <= 390));
  await page.click('#btn-scenarios-run');
  await page.waitForFunction(
    () => (document.querySelector('#scenarios-status')?.textContent || '').includes('passed'),
    { timeout: 30000 });
  check('scenarios run completes: 43/43 passed', (await page.locator('#scenarios-summary').textContent()).includes('43/43 passed'));
  check('scenarios table lists all 43 scenarios', (await page.locator('#scenarios-results .wf-step').count()) === 43);
  check('scenarios table shows no failures', (await page.locator('#scenarios-results .scen-badge-fail').count()) === 0
    && (await page.locator('#scenarios-results .scen-badge-pass').count()) === 43);
  const scenText = await page.locator('#scenarios-results').textContent();
  check('down-provider scenario D02 reroutes Groq-down to ERNIE in the UI',
    scenText.includes('D02') && scenText.includes('baidu/ernie-5.5-flash-preview:free'));
  check('fallback scenario F01 shows the handover model in the UI',
    scenText.includes('F01') && scenText.includes('baidu/ernie-5.5-flash-preview:free'));
  check('paid scenario M02 shows the opted-in paid pick in the UI',
    scenText.includes('M02') && scenText.includes('gpt-5'));
  check('limits scenarios L02/L05 show the cap reroute and the Tinsel pick in the UI',
    scenText.includes('L02') && scenText.includes('nvidia/nemotron-3-ultra-550b-a55b')
    && scenText.includes('L05') && scenText.includes('stealth/tinsel-alpha'));
  await page.click('#mode-jobs');
  await page.waitForTimeout(300);
  check('running scenarios wrote no jobs into the Jobs view', (await page.locator('#jobs-list .job-row').count()) === 0);
  await page.click('#mode-route');
  await page.waitForTimeout(300);

  // Desktop: no overflow at 1280px.
  const desk = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await desk.goto(BASE + '/', { waitUntil: 'networkidle' });
  await desk.waitForTimeout(500);
  check('desktop no overflow', await desk.evaluate(() => document.documentElement.scrollWidth <= 1280));
  await desk.close();

  // ---- Dec 5 phone bug: Jobs never loading on a stale cached copy ----
  // A second browser profile seeded with the OLD history record — one
  // good entry plus corrupt junk, exactly the shape a phone can hold
  // after a half-written write — must still boot, migrate the good
  // entry, and open Jobs with the migrated run listed.
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx2.addInitScript(() => {
    localStorage.setItem('model-router-history', JSON.stringify([null, 'junk',
      { type: 'translate', model: 'Groq gpt-oss-120b', costUsd: 0.00001, latencyMs: 450, fallback: false, simulated: true, at: '2026-12-05T10:00:00.000Z' }]));
  });
  const page2 = await ctx2.newPage();
  page2.on('pageerror', (e) => errors.push('page2 pageerror: ' + e.message));
  page2.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push('page2 console: ' + m.text()); });
  await page2.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page2.waitForTimeout(600);
  check('corrupt legacy history does not kill boot — home still renders', await page2.locator('text=Model Router').first().isVisible());
  await page2.click('#mode-jobs');
  await page2.waitForTimeout(400);
  check('corrupt legacy history migrates the good entry — Jobs lists 1 run', (await page2.locator('#jobs-list .job-row').count()) === 1);
  check('migrated job keeps the model label', (await page2.locator('#jobs-list').textContent()).includes('Groq gpt-oss-120b'));
  check('stale-version banner stays hidden on the seeded profile too', await page2.locator('#version-banner').isHidden());
  await ctx2.close();

  check('no page errors or console errors during the flow', errors.length === 0, errors.join(' | ').slice(0, 300));
} catch (e) {
  console.log('  FAIL e2e threw: ' + (e && e.message));
  failures++;
} finally {
  await browser.close();
  server.close();
}
console.log(`\n${count - failures}/${count} passed`);
process.exit(failures ? 1 : 0);
