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

console.log(`\n${count - failures}/${count} passed`);
process.exit(failures ? 1 : 0);
