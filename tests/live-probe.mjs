/* Live UI probe — NOT part of the regression suite (it hits production).
   Verifies the deployed app's UI in headless Chromium: 3 steps, route
   with no key, override, compare, history, swipe, no overflow, health.
   Needs the CONNECT relay first:
   `node tests/proxy-relay.mjs` in another shell, then `node tests/live-probe.mjs`.
   Exit 0 = green. */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = require('/home/hatch/workspace/ad-maker/node_modules/playwright'));
}

const BASE = process.env.LIVE_URL || 'https://model-router-rtumma756.vercel.app';
let failures = 0, count = 0;
function check(name, ok, extra = '') {
  count++;
  console.log((ok ? '  PASS ' : '  FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!ok) failures++;
}

// Needs the CONNECT relay for egress: run `node tests/proxy-relay.mjs`
// in another shell first, then this script.
const browser = await chromium.launch({ channel: 'chromium', args: ['--proxy-server=http://127.0.0.1:3129'] });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => { console.log('  PAGEERROR ' + e.message); failures++; });
page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
try {
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  check('home renders live', await page.locator('text=Model Router').first().isVisible());
  check('7 task-type chips live', (await page.locator('#type-row .chip').count()) === 7);
  check('fresh load live selects the Translate chip (chip and state agree)', await page.locator('#type-row [data-type="translate"]').evaluate((el) => el.classList.contains('selected')));
  check('fresh load live prompt is the translate sample', (await page.locator('#f-prompt').inputValue()) === 'Translate "Good morning, how are you?" into Spanish.');
  check('health dots render live', (await page.locator('#health-dots .dot').count()) === 6);
  check('health dots are up/unknown, never all down', (await page.locator('#health-dots .dot.down').count()) < 6);
  check('no overflow live at 390px', await page.evaluate(() => document.documentElement.scrollWidth <= 390));
  // Step 2 with NO key.
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(600);
  check('route pick live with no key', (await page.locator('#route-model').textContent()).includes('gpt-oss-120b'));
  check('four reasons live', (await page.locator('#route-reasons .reason').count()) === 4);
  check('receipt live with fallback chain', (await page.locator('#route-receipt').textContent()).includes('Fallback chain'));
  check('price table live incl. Nano Banana retirement', (await page.locator('#price-table').textContent()).includes('Mar 15, 2027'));
  check('alternates live', (await page.locator('#alternates .alt').count()) >= 1);
  // Override.
  await page.locator('#alternates [data-override]').first().click();
  await page.waitForTimeout(300);
  check('override works live', /Gemini|OpenRouter|Mistral/.test(await page.locator('#route-model').textContent()));
  // All four reasons must re-derive from the NEW pick, never the router's
  // original pick (v1 bug: uptime still said "groq is up" after an
  // override to Gemini).
  const pickLabel = (await page.locator('#route-model').textContent()).trim();
  const pickProvider = (await page.locator('#route-provider').textContent()).split('·')[0].trim();
  const reasonTexts = await page.locator('#route-reasons .reason').allTextContents();
  check('override live: uptime reason names the new provider, not the old one',
    new RegExp(pickProvider, 'i').test(reasonTexts[0]) && !/groq is up/i.test(reasonTexts[0]), reasonTexts[0]);
  check('override live: cost, quality and type reasons name the new pick',
    reasonTexts.slice(1).every((t) => t.includes(pickLabel)), reasonTexts.slice(1).join(' | ').slice(0, 240));
  check('override live: receipt notes the override', (await page.locator('#route-receipt').textContent()).includes('Overridden by you'));
  // Step 3: no-key state, simulated run, history, compare.
  await page.click('[data-goto="3"]');
  await page.waitForTimeout(500);
  check('no-key note live', (await page.locator('#run-note').textContent()).includes('No key'));
  await page.click('#btn-simulate');
  await page.waitForTimeout(1800);
  check('simulated run result live', await page.locator('#run-result').isVisible());
  check('measured cost + latency live', (await page.locator('#run-measured').textContent()).includes('latency'));
  check('history logs the run live', (await page.locator('#history-list .hist').count()) === 1);
  await page.click('#btn-compare');
  await page.waitForTimeout(300);
  check('compare renders live', (await page.locator('#compare-out .cmp-cell').count()) === 2);
  check('no overflow live on step 3', await page.evaluate(() => document.documentElement.scrollWidth <= 390));
  // Swipe with mouse drag live.
  await page.click('.step-dot[data-step="2"]');
  await page.waitForTimeout(300);
  await page.mouse.move(300, 400);
  await page.mouse.down();
  await page.mouse.move(150, 400, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  check('mouse-drag swipe live goes to step 3', await page.locator('#step-3').evaluate((el) => el.classList.contains('active')));
  // Keys sheet live.
  check('header button live reads "API keys" on screen and in the accessibility tree',
    (await page.locator('#btn-keys').textContent()).trim() === 'API keys'
    && (await page.locator('#btn-keys').getAttribute('aria-label')) === 'API keys');
  await page.click('#btn-keys');
  await page.waitForTimeout(300);
  check('keys sheet live with 6 provider fields', (await page.locator('#key-fields .key-row').count()) === 6);
  await page.click('#btn-close-keys');
  // Start over live: restores the fresh-load state (v1 bug: task type and
  // prompt stayed as the user left them).
  await page.click('.step-dot[data-step="3"]');
  await page.waitForTimeout(300);
  await page.click('#btn-start-over');
  await page.waitForTimeout(300);
  check('start over live returns to step 1', await page.locator('#step-1').evaluate((el) => el.classList.contains('active')));
  check('start over live selects the Translate chip', await page.locator('#type-row [data-type="translate"]').evaluate((el) => el.classList.contains('selected')));
  check('start over live restores the original sample prompt', (await page.locator('#f-prompt').inputValue()) === 'Translate "Good morning, how are you?" into Spanish.');
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(500);
  check('start over live clears the override — route is the router pick again', (await page.locator('#route-model').textContent()).includes('gpt-oss-120b'));
  // Voice picker live: choosing TTS routes to a TTS model.
  await page.click('.step-dot[data-step="1"]');
  await page.click('#type-row [data-type="voice"]');
  await page.selectOption('#f-voice-need', 'tts');
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(500);
  check('voice TTS live routes to Google Cloud TTS', (await page.locator('#route-model').textContent()).includes('Google Cloud TTS'));
  // ---- Workflows mode live ----
  await page.click('#mode-workflows');
  await page.waitForTimeout(400);
  check('workflows mode live shows 4 templates', (await page.locator('#wf-templates .chip').count()) === 4);
  check('no overflow live at 390px in workflows mode', await page.evaluate(() => document.documentElement.scrollWidth <= 390));
  // Fix round: Custom chain with no steps shows the empty state, never
  // the previous template's steps.
  await page.click('#wf-templates [data-wf="custom"]');
  await page.waitForTimeout(300);
  check('custom chain live with no steps shows the empty state',
    (await page.locator('#wf-steps').textContent()).includes('No steps yet')
    && (await page.locator('#wf-steps .wf-step').count()) === 0);
  for (const [id, needle, label] of [['translate-doc', 'gpt-oss-120b', 'Translate'], ['make-ad', 'Google Cloud TTS', 'Make an ad'], ['research-brief', 'Long brief?', 'Research brief']]) {
    await page.click(`#wf-templates [data-wf="${id}"]`);
    await page.waitForTimeout(300);
    const stepsText = await page.locator('#wf-steps').textContent();
    check(`workflow preview live: ${label} shows per-step routed models`, stepsText.includes(needle), stepsText.slice(0, 200));
  }
  await page.click('#wf-templates [data-wf="translate-doc"]');
  await page.waitForTimeout(300);
  // Fix round: preview token counts are real estimates, never "~0 in".
  check('workflow preview live token counts are real, never "~0 in"',
    !(await page.locator('#wf-steps').textContent()).includes('~0 in'));
  await page.click('#btn-wf-run-sim');
  await page.waitForTimeout(5000);
  check('simulated workflow run live completes with 4 per-step results', (await page.locator('#wf-results .wf-step').count()) === 4);
  check('workflow totals live show cost + latency', (await page.locator('#wf-totals').textContent()).includes('Total cost'));
  check('run log live renders as JSON', (await page.locator('#wf-log').textContent()).includes('"workflowId": "translate-doc"'));
  const dlPromise = page.waitForEvent('download', { timeout: 5000 });
  await page.click('#btn-wf-export');
  const dl = await dlPromise;
  check('run log live downloads as a JSON file', dl.suggestedFilename().startsWith('workflow-log-') && dl.suggestedFilename().endsWith('.json'), dl.suggestedFilename());
  // Fix round: switching templates clears the previous run's results.
  await page.click('#wf-templates [data-wf="make-ad"]');
  await page.waitForTimeout(300);
  check('switching templates live clears the previous run result',
    (await page.locator('#wf-results').textContent()).trim() === ''
    && await page.locator('#wf-totals').isHidden()
    && await page.locator('#wf-log').isHidden()
    && await page.locator('#btn-wf-export').isDisabled());
  // Fix round: make-ad simulated run — chained outputs end on whole words.
  await page.click('#btn-wf-run-sim');
  await page.waitForTimeout(5000);
  const adResults = await page.locator('#wf-results').textContent();
  check('simulated make-ad run live completes with 3 steps', (await page.locator('#wf-results .wf-step').count()) === 3);
  check('simulated chained outputs live end on whole words, never mid-word',
    !adResults.includes('"Simulat"') && !adResults.includes(' fr would appear'), adResults.slice(0, 400));
  // Custom chain live: add 2 steps, use it, run simulated.
  await page.selectOption('#wf-add-type', 'chat');
  await page.click('#btn-wf-add-step');
  await page.selectOption('#wf-add-type', 'summarise');
  await page.click('#btn-wf-add-step');
  await page.waitForTimeout(200);
  check('custom chain live lists the 2 added steps', (await page.locator('#wf-custom-steps .wf-step').count()) === 2);
  await page.click('#btn-wf-use-custom');
  await page.waitForTimeout(300);
  await page.fill('#wf-input', 'Hello world, this is a test input for the custom chain.');
  await page.click('#btn-wf-run-sim');
  await page.waitForTimeout(3000);
  check('custom chain live simulated run completes with 2 steps', (await page.locator('#wf-results .wf-step').count()) === 2
    && (await page.locator('#wf-log').textContent()).includes('"workflowId": "custom"'));
  check('no overflow live after a workflow run', await page.evaluate(() => document.documentElement.scrollWidth <= 390));
  // ---- Jobs view live: one shared record (1 single + 3 workflows) ----
  await page.click('#mode-jobs');
  await page.waitForTimeout(400);
  check('hero ring is static live — no infinite spin on any .anim-ring',
    await page.evaluate(() => [...document.querySelectorAll('.anim-ring')].length >= 2
      && [...document.querySelectorAll('.anim-ring')].every((el) => {
        const cs = getComputedStyle(el);
        return cs.animationName === 'none' && cs.animationDuration === '0s';
      })));
  check('jobs mode live lists every run — 1 single + 3 workflows', (await page.locator('#jobs-list .job-row').count()) === 4);
  check('jobs summary live rolls up runs + cost', (await page.locator('#jobs-summary').textContent()).includes('4 runs'));
  const jobsTextLive = await page.locator('#jobs-list').textContent();
  check('jobs rows live show kind + model + cost + latency',
    jobsTextLive.includes('single') && jobsTextLive.includes('workflow') && jobsTextLive.includes('gpt-oss-120b') && jobsTextLive.includes('$') && /ms/.test(jobsTextLive));
  check('no overflow live in jobs mode', await page.evaluate(() => document.documentElement.scrollWidth <= 390));
  await page.locator('#jobs-list [data-view-job]').first().click();
  await page.waitForTimeout(300);
  check('job detail live shows the run log JSON', await page.locator('#job-detail').isVisible()
    && (await page.locator('#job-detail-log').textContent()).includes('"workflowId": "custom"'));
  await page.locator('#jobs-list [data-reopen-job]').last().click();
  await page.waitForTimeout(400);
  check('reopen single job live shows its result on Step 3', await page.locator('#step-3').isVisible()
    && await page.locator('#run-result').isVisible());
  // Back to Single route live: the 3-step flow is intact. (The voice
  // TTS test left the type on Voice, so pick Translate first.)
  await page.click('#mode-route');
  await page.waitForTimeout(300);
  await page.click('.step-dot[data-step="1"]');
  await page.click('#type-row [data-type="translate"]');
  await page.waitForTimeout(300);
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(500);
  check('3-step flow live still routes Translate → Groq after workflows', (await page.locator('#route-model').textContent()).includes('gpt-oss-120b'));
  // /api/health live via the page's own fetch (same origin).
  const health = await page.evaluate(async () => {
    const r = await fetch('/api/health');
    return { status: r.status, body: await r.json() };
  });
  check('/api/health answers live with per-provider statuses',
    health.status === 200 && Array.isArray(health.body.providers) && health.body.providers.length >= 6,
    'providers=' + (health.body.providers || []).length);
  // Dec 5 cache-bust fix: the served page must carry the build SHA in
  // the meta + ?v= asset URLs, and version.json must agree — otherwise
  // a phone can keep running a stale cached copy and the Jobs tap does
  // nothing (the Dec 5 phone report).
  const ver = await page.evaluate(async () => {
    const meta = document.querySelector('meta[name="build-sha"]')?.content || '';
    const v = await (await fetch('/version.json', { cache: 'no-store' })).json();
    const html = await (await fetch('/')).text();
    return { meta, short: v.short || '', hasV: /app\.js\?v=[0-9a-f]+/.test(html) && /styles\.css\?v=[0-9a-f]+/.test(html) };
  });
  check('live build SHA: page meta matches version.json', ver.meta.length >= 7 && ver.meta === ver.short, `${ver.meta} vs ${ver.short}`);
  check('live index.html busts the cache (?v=<sha> on app.js + styles.css)', ver.hasV);
  check('stale-version banner stays hidden on the current build', await page.locator('#version-banner').isHidden());
  // Dec 5 phone bug, seeded profile: the OLD history key with one good
  // entry + corrupt junk must still boot and open Jobs with the
  // migrated run — the shape a phone can hold after a half-written write.
  const ctxSeed = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctxSeed.addInitScript(() => {
    localStorage.setItem('model-router-history', JSON.stringify([null, 'junk',
      { type: 'translate', model: 'Groq gpt-oss-120b', costUsd: 0.00001, latencyMs: 450, fallback: false, simulated: true, at: '2026-12-05T10:00:00.000Z' }]));
  });
  const pageSeed = await ctxSeed.newPage();
  pageSeed.on('pageerror', (e) => { console.log('  PAGEERROR (seeded) ' + e.message); failures++; });
  await pageSeed.goto(BASE + '/', { waitUntil: 'networkidle' });
  await pageSeed.waitForTimeout(1200);
  check('seeded corrupt legacy history boots live', await pageSeed.locator('text=Model Router').first().isVisible());
  await pageSeed.click('#mode-jobs');
  await pageSeed.waitForTimeout(400);
  check('seeded corrupt legacy history opens Jobs with the migrated run live', (await pageSeed.locator('#jobs-list .job-row').count()) === 1
    && (await pageSeed.locator('#jobs-list').textContent()).includes('Groq gpt-oss-120b'));
  await ctxSeed.close();
  // Dec 5 health-probe fix: with /api/health stalled 20s, the probe
  // must fail fast into the unreachable path (~8s), never hang.
  const ctxSlow = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pageSlow = await ctxSlow.newPage();
  await pageSlow.route('**/api/health', async (route) => {
    await new Promise((r) => setTimeout(r, 20000));
    try { await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ providers: [] }) }); } catch { /* client already aborted */ }
  });
  await pageSlow.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  let unreachableInTime = false;
  try {
    await pageSlow.waitForFunction(
      () => (document.querySelector('#health-time')?.textContent || '').includes('probe unreachable'),
      { timeout: 12000 });
    unreachableInTime = true;
  } catch { /* timed out — the probe hung */ }
  check('stalled health probe fails fast (unreachable text within ~12s, not a hang)', unreachableInTime);
  await ctxSlow.close();
  // Dec 5 scenarios battery: the Scenarios mode runs all 43 scenarios
  // green on production, including the deliberately-down provider case
  // (D02: Groq down reroutes translate to ERNIE) — all simulated, no
  // keys, and it must not write jobs into the Jobs view.
  await page.click('#mode-jobs');
  await page.waitForTimeout(400);
  const jobsBeforeScenarios = await page.locator('#jobs-list .job-row').count();
  await page.click('#mode-scenarios');
  await page.waitForTimeout(400);
  check('scenarios mode opens live', await page.locator('#scenarios').isVisible());
  await page.click('#btn-scenarios-run');
  let scenDone = false;
  try {
    await page.waitForFunction(
      () => (document.querySelector('#scenarios-status')?.textContent || '').includes('passed'),
      { timeout: 30000 });
    scenDone = true;
  } catch { /* timed out — the battery did not finish */ }
  check('scenarios battery finishes live', scenDone);
  check('scenarios battery is 43/43 passed live', (await page.locator('#scenarios-summary').textContent()).includes('43/43 passed'));
  check('scenarios table lists 43 rows live, none failed', (await page.locator('#scenarios-results .wf-step').count()) === 43
    && (await page.locator('#scenarios-results .scen-badge-fail').count()) === 0);
  const scenLive = await page.locator('#scenarios-results').textContent();
  check('down-provider scenario D02 reroutes Groq-down to ERNIE live', scenLive.includes('D02') && scenLive.includes('baidu/ernie-5.5-flash-preview:free'));
  await page.click('#mode-jobs');
  await page.waitForTimeout(400);
  check('scenarios wrote no jobs live', (await page.locator('#jobs-list .job-row').count()) === jobsBeforeScenarios,
    `jobs before ${jobsBeforeScenarios}`);
  await page.click('#mode-route');
  await page.waitForTimeout(300);
  check('single-route flow still picks Groq gpt-oss-120b for Translate live', await (async () => {
    // Mode switch keeps the step you were on — go back to step 1 first
    // (same recovery as the local e2e), or the step-1 button is hidden.
    await page.click('.step-dot[data-step="1"]');
    await page.waitForTimeout(300);
    await page.click('[data-goto="2"]');
    await page.waitForTimeout(500);
    return (await page.locator('#route-model').textContent()).includes('gpt-oss-120b');
  })());
  // ---- Dec 5 new models: free-tier limits wired into routing, live ----
  // On Step 2 with Translate: the usage table lists the three new
  // models with their limits and caveats.
  const usageLive = await page.locator('#usage-table').textContent();
  check('usage table live lists the three new models with limits + caveats',
    usageLive.includes('Gemini 3.8 Flash') && usageLive.includes('20 requests/day')
    && usageLive.includes('Nemotron 3 Ultra') && usageLive.includes('10,000 requests/day')
    && usageLive.includes('Tinsel Alpha') && usageLive.includes('No published daily limit')
    && usageLive.includes('evaluation-only') && usageLive.includes('no Zero Data Retention')
    && usageLive.includes('20 of 20 left today'), usageLive.slice(0, 300));
  check('price table live lists the three new models',
    (await page.locator('#price-table').textContent()).includes('Gemini 3.8 Flash')
    && (await page.locator('#price-table').textContent()).includes('Nemotron 3 Ultra')
    && (await page.locator('#price-table').textContent()).includes('Tinsel Alpha'));
  // Architecture + bulk reason routes to Gemini 3.8 Flash.
  await page.click('.step-dot[data-step="1"]');
  await page.click('#type-row [data-type="reason"]');
  await page.fill('#f-prompt', 'Design the system architecture for a multi-tenant billing service.');
  await page.check('#f-architecture');
  await page.check('#f-bulk');
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(500);
  check('architecture reason live routes to Gemini 3.8 Flash', (await page.locator('#route-model').textContent()).includes('Gemini 3.8 Flash'));
  // Drive Gemini's 20/day allowance to its edge with +1 use: the route
  // must skip it, name the cap, and fall to Nemotron.
  await page.evaluate(() => {
    for (let i = 0; i < 20; i++) document.querySelector('[data-add-use="gemini-3.8-flash"]').click();
  });
  await page.waitForTimeout(400);
  check('exhausted Gemini allowance live reroutes to Nemotron', (await page.locator('#route-model').textContent()).includes('Nemotron 3 Ultra'));
  check('exhausted-cap reason live names the 20/day cap + midnight Pacific reset',
    (await page.locator('#route-reasons').textContent()).includes('20 requests/day')
    && (await page.locator('#route-reasons').textContent()).includes('midnight Pacific'));
  check('exhausted-cap chain live excludes Gemini', !(await page.locator('#route-chain').textContent()).includes('Gemini 3.8 Flash'));
  await page.click('#btn-reset-usage');
  await page.waitForTimeout(400);
  check('reset demo usage live restores Gemini as the architecture pick', (await page.locator('#route-model').textContent()).includes('Gemini 3.8 Flash'));
  // Small-edit code routes to Tinsel; a reason task never picks it.
  await page.click('.step-dot[data-step="1"]');
  await page.click('#type-row [data-type="code"]');
  await page.uncheck('#f-architecture');
  await page.uncheck('#f-bulk');
  await page.fill('#f-prompt', 'Fix the off-by-one error in the loop.');
  await page.check('#f-small-edit');
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(500);
  check('small-edit code live routes to Tinsel Alpha', (await page.locator('#route-model').textContent()).includes('Tinsel Alpha'));
  await page.click('.step-dot[data-step="1"]');
  await page.click('#type-row [data-type="reason"]');
  await page.fill('#f-prompt', 'Plan the migration to the new billing system.');
  await page.click('[data-goto="2"]');
  await page.waitForTimeout(500);
  check('planning live never picks Tinsel', !(await page.locator('#route-model').textContent()).includes('Tinsel')
    && !(await page.locator('#route-chain').textContent()).includes('Tinsel'));
  check('no overflow live at 390px on step 2 with the usage table', await page.evaluate(() => document.documentElement.scrollWidth <= 390));
  // Leave the demo clean: usage counters reset (nothing was spent —
  // the probe profile is disposable, but the reset path is the proof)
  // and no jobs left from the probe's own runs.
  await page.click('#btn-reset-usage');
  await page.waitForTimeout(300);
  check('demo left clean live: usage reset to 20 left', (await page.locator('#usage-table').textContent()).includes('20 of 20 left today'));
  await page.click('#mode-jobs');
  await page.waitForTimeout(400);
  await page.click('#btn-clear-jobs');
  await page.waitForTimeout(300);
  check('demo left clean live: jobs cleared', (await page.locator('#jobs-list .job-row').count()) === 0);
  await page.click('#mode-route');
  await page.waitForTimeout(300);
  // Desktop live.
  const desk = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await desk.goto(BASE + '/', { waitUntil: 'networkidle' });
  await desk.waitForTimeout(800);
  check('desktop no overflow live', await desk.evaluate(() => document.documentElement.scrollWidth <= 1280));
  await desk.close();
  check('no page/console errors live', errors.length === 0, errors.join(' | ').slice(0, 300));
} catch (e) {
  console.log('  FAIL probe threw: ' + (e && e.message));
  failures++;
} finally {
  await browser.close();
}
console.log(`\n${count - failures}/${count} passed`);
process.exit(failures ? 1 : 0);
