/* Model Router live smoke — checks the production deployment serves the
   app and that /api/health answers. Must NOT burn a real model call:
   /api/health is a free probe endpoint (no keys, no model call).
   Run: node tests/smoke-live.mjs  (exit 0 = green) */
const BASE = process.env.LIVE_URL || 'https://model-router-rtumma756.vercel.app';

let failures = 0, count = 0;
function check(name, ok, extra = '') {
  count++;
  console.log((ok ? '  PASS ' : '  FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!ok) failures++;
}

async function get(path) {
  const r = await fetch(BASE + path);
  return { status: r.status, text: await r.text(), json: null };
}

const home = await get('/');
check('homepage 200', home.status === 200, String(home.status));
check('homepage has app title', home.text.includes('Model Router'));
check('homepage references router.js + app.js', home.text.includes('router.js') && home.text.includes('app.js'));
// Dec 5 cache-bust fix: every local asset URL carries ?v=<build SHA> so a
// new deployment can never be served with an old cached script, and the
// running build's SHA is in the page meta + version.json for the
// stale-version banner. (The user's phone held a stale cached copy and
// the Jobs tap did nothing.)
check('homepage busts the cache: app.js + styles.css carry ?v=<sha>', /app\.js\?v=[0-9a-f]+/.test(home.text) && /styles\.css\?v=[0-9a-f]+/.test(home.text));
const buildSha = (home.text.match(/<meta name="build-sha" content="([0-9a-f]+)">/) || [])[1] || '';
check('homepage carries the build SHA meta', buildSha.length >= 7, buildSha);
check('homepage has the stale-version banner (hidden until a newer build ships)', home.text.includes('id="version-banner"'));
const vres = await fetch(BASE + '/version.json');
check('version.json 200', vres.status === 200, String(vres.status));
const vj = await vres.json();
check('version.json carries sha + short + builtAt', typeof vj.sha === 'string' && typeof vj.short === 'string' && typeof vj.builtAt === 'string', JSON.stringify(vj).slice(0, 120));
check('version.json short matches the homepage build-sha meta', vj.short === buildSha, `${vj.short} vs ${buildSha}`);
const appText = (await get('/app.js')).text;
check('served app.js aborts a stalled health probe (AbortController, 8s)', appText.includes('AbortController') && appText.includes('HEALTH_TIMEOUT_MS') && appText.includes('8000'));
check('served app.js guards the legacy migration at boot', appText.includes('migrateLegacyHistory(localStorage, LS_HISTORY, LS_JOBS)') && appText.includes('Legacy history could not be migrated'));
check('served app.js imports the modules with the cache-busting query', appText.includes("router.js?v=") && appText.includes("orchestrate.js?v=") && appText.includes("jobs.js?v="));
check('homepage references the jobs module', home.text.includes('jobs.js'));
for (const f of ['/router.js', '/orchestrate.js', '/jobs.js', '/app.js', '/styles.css']) {
  const r = await get(f);
  check(`${f} 200`, r.status === 200, String(r.status));
}
const routerText = (await get('/router.js')).text;
check('served router.js has the route API', routerText.includes('export function route') && routerText.includes('gpt-oss-120b'));
const orchText = (await get('/orchestrate.js')).text;
check('served orchestrate.js has the workflow API', orchText.includes('export async function runWorkflow') && orchText.includes('translate-doc'));
check('served orchestrate.js has the unified runTask entry point', orchText.includes('export async function runTask'));
const jobsText = (await get('/jobs.js')).text;
check('served jobs.js has the shared record API', jobsText.includes('export function addJob') && jobsText.includes('export function normalizeJob') && jobsText.includes('export function migrateLegacyHistory'));
// Dec 5 phone bug: the hero ring spun forever and read as a loading
// spinner, so the served stylesheet must carry no spin animation.
const cssText = (await get('/styles.css')).text;
const servedRingRule = (cssText.match(/\.anim-ring\s*\{[^}]*\}/) || [''])[0];
check('served styles.css: .anim-ring has no animation property', !/animation\s*:/.test(servedRingRule), servedRingRule);
check('served styles.css: no @keyframes spin rule remains', !/@keyframes\s+spin/.test(cssText));
check('served router.js has the Nano Banana retirement note', routerText.includes('2027-03-15'));
// /api/health: free probe, no keys, no model call burned.
const h = await fetch(BASE + '/api/health');
check('/api/health 200', h.status === 200, String(h.status));
const hj = await h.json();
check('/api/health returns per-provider statuses',
  Array.isArray(hj.providers) && hj.providers.length >= 6 && hj.providers.every((p) => ['up', 'down'].includes(p.status)),
  JSON.stringify(hj.providers || []).slice(0, 200));
check('/api/health statuses carry an http status (auth errors count as UP)',
  hj.providers.every((p) => p.status === 'down' || typeof p.httpStatus === 'number'));
const h2 = await fetch(BASE + '/api/health');
const hj2 = await h2.json();
check('/api/health second call is served from the 60s cache', hj2.cached === true, String(hj2.cached));
// Wrong method: 405 without touching any model or key.
const post = await fetch(BASE + '/api/health', { method: 'POST' });
check('/api/health POST answers 405 method_not_allowed', post.status === 405 && (await post.text()).includes('method_not_allowed'), String(post.status));
// Dec 5 scenarios battery: the module ships and the app wires the
// fourth mode chip.
const scen = await get('/scenarios.js');
check('scenarios.js 200', scen.status === 200, String(scen.status));
check('served scenarios.js defines the 43-scenario battery', scen.text.includes('runScenarios') && scen.text.includes('SCENARIOS'));
check('homepage has the fourth mode chip (Scenarios)', home.text.includes('id="mode-scenarios"') && home.text.includes('id="scenarios"'));
check('served app.js imports the scenarios module', appText.includes('scenarios.js?v=') && appText.includes('runScenarios'));
// Dec 5 new models: the usage module ships, the router carries the
// three models with their free-tier limits, and the homepage shows
// the usage table + reset control.
const usageRes = await get('/usage.js');
const usageText = usageRes.text;
check('usage.js 200', usageRes.status === 200, String(usageRes.status));
check('served usage.js has the allowance API', usageText.includes('export function getUsageMap') && usageText.includes('export function recordUse') && usageText.includes('export function resetUsage') && usageText.includes('USAGE_LS_KEY'));
check('served router.js carries the new models incl. ERNIE', routerText.includes('gemini-3.8-flash') && routerText.includes('nvidia/nemotron-3-ultra-550b-a55b') && routerText.includes('stealth/tinsel-alpha') && routerText.includes('baidu/ernie-5.5-flash-preview:free'));
check('served router.js carries the free-tier limits + role gate', routerText.includes('freeLimits') && routerText.includes('midnight-pacific') && routerText.includes('small-edit') && routerText.includes('ROLE_BONUS'));
check('homepage has the usage table + reset demo usage control', home.text.includes('id="usage-table"') && home.text.includes('id="btn-reset-usage"'));
check('served app.js imports the usage module', appText.includes('usage.js?v=') && appText.includes('getUsageMap'));

console.log(`\n${count - failures}/${count} passed`);
process.exit(failures ? 1 : 0);
