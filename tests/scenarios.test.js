/* Model Router scenario battery — runs every scenario in scenarios.js
   and asserts each one passes, plus structural guards (the battery is
   pure: no jobs record, no keys, no history, no real model calls).
   Run: node tests/scenarios.test.js  (exit 0 = green) */
import S from '../scenarios.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const { SCENARIOS, SCENARIO_GROUPS, runScenarios, validateTask, routeWithCap, reasonsNamePick, STT_WORKFLOW_ERROR } = S;

let failures = 0, count = 0;
function check(name, ok, extra = '') {
  count++;
  console.log((ok ? '  PASS ' : '  FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!ok) failures++;
}

// ---- structure: every group the task asked for is covered ----
const groups = [...new Set(SCENARIOS.map((s) => s.group))];
check('battery covers all 10 groups', SCENARIO_GROUPS.every((g) => groups.includes(g)), groups.join(','));
check('battery has 42 scenarios', SCENARIOS.length === 42, String(SCENARIOS.length));
check('scenario ids are unique', new Set(SCENARIOS.map((s) => s.id)).size === SCENARIOS.length);
check('every scenario has id/group/name/run', SCENARIOS.every((s) => s.id && s.group && s.name && typeof s.run === 'function'));
const perGroup = {};
for (const s of SCENARIOS) perGroup[s.group] = (perGroup[s.group] || 0) + 1;
check('task variety covers all 10 cases', perGroup.task === 10, String(perGroup.task));
check('preference variety covers 5 cases', perGroup.preference === 5, String(perGroup.preference));
check('provider-down covers 4 cases', perGroup.down === 4, String(perGroup.down));
check('fallback covers 2 cases', perGroup.fallback === 2, String(perGroup.fallback));
check('caps cover 3 cases', perGroup.cap === 3, String(perGroup.cap));
check('paid covers 2 cases', perGroup.paid === 2, String(perGroup.paid));
check('override covers 3 cases', perGroup.override === 3, String(perGroup.override));
check('edge covers 3 cases', perGroup.edge === 3, String(perGroup.edge));
check('limits covers 6 cases', perGroup.limits === 6, String(perGroup.limits));
check('workflow covers 4 cases', perGroup.workflow === 4, String(perGroup.workflow));

// ---- purity: the battery never writes jobs, keys or history ----
const src = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scenarios.js'), 'utf-8');
check('scenarios.js never imports the jobs record', !src.includes('jobs.js'));
check('scenarios.js never touches localStorage or keys', !src.includes('localStorage') && !src.includes('model-router-keys'));
check('scenarios.js never enables a real model call (simulate stays on)', !/simulate:\s*false/.test(src));
check('STT workflow error matches the app’s wording exactly',
  STT_WORKFLOW_ERROR === 'Speech-to-text needs a live mic recording — run STT from Single route → Run instead.');

// ---- helpers behave ----
check('validateTask accepts a good task', validateTask({ type: 'chat', prompt: 'hi' }).ok === true);
check('validateTask refuses an empty prompt', validateTask({ type: 'chat', prompt: '  ' }).ok === false);
check('validateTask refuses an unknown type', validateTask({ type: 'teleport', prompt: 'x' }).ok === false);
const capHit = routeWithCap({ type: 'image', prompt: 'a cat' }, {}, 0.000001);
check('routeWithCap reports no-fit plainly under a tiny cap', capHit.noFit === true && capHit.model === null && /Nothing fits/.test(capHit.message || ''));
const capOk = routeWithCap({ type: 'translate', prompt: 'Hello', targetLanguage: 'Spanish' }, {}, 0.10);
check('routeWithCap passes a normal pick under a $0.10 cap', capOk.withinCap === true && capOk.model === 'gpt-oss-120b');

// ---- run the whole battery: every scenario must pass ----
const started = Date.now();
const report = await runScenarios();
console.log(`  — battery ran in ${Date.now() - started}ms: ${report.passed}/${report.total} passed`);
check('battery totals add up', report.passed + report.failed === report.total && report.total === SCENARIOS.length,
  `${report.passed} passed, ${report.failed} failed of ${report.total}`);
for (const r of report.results) {
  check(`scenario ${r.id} ${r.name}`, r.pass, r.pass ? '' : `expected: ${r.expected} | got: ${r.actual}`);
  if (r.pass) {
    // A passing scenario still reports its evidence: a model (or an
    // honest null for the no-route / no-fit / validation cases).
    check(`scenario ${r.id} reports a chain array`, Array.isArray(r.chain), JSON.stringify(r.chain).slice(0, 80));
  }
}

if (failures) {
  console.log(`\n${failures} failure(s) in ${count} checks.`);
  process.exit(1);
}
console.log(`\nAll ${count} scenario checks green (${report.passed}/${report.total} scenarios passed).`);
