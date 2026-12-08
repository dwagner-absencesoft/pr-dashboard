const test = require('node:test');
const assert = require('node:assert');
const { classifyLog } = require('../lib/classify');
const { actions, health } = require('../lib/actions');
const { latestChecks, ticketsIn } = require('../lib/collect');
const { render } = require('../lib/render');
const sample = require('../examples/sample-data.json');

const log = lines => lines.map(l => `test\tRun tests\t2026-01-01T00:00:00.0000000Z ${l}`).join('\n');

test('classifies assertion failures as REAL with a location', () => {
  const r = classifyLog(log(['Running...', 'AssertionError: expected 3 to equal 2', '    at src/reports/export.test.ts:48:11']));
  assert.strictEqual(r.kind, 'REAL');
  assert.strictEqual(r.location, 'src/reports/export.test.ts:48');
});

test('reads MSBuild-style locations', () => {
  const r = classifyLog(log(['src/Foo/Bar.cs(12,5): error CS1002: ; expected']));
  assert.deepStrictEqual([r.kind, r.location], ['REAL', 'src/Foo/Bar.cs:12']);
});

test('classifies artifact and network failures as INFRA', () => {
  assert.strictEqual(classifyLog(log(['Unable to download artifact(s): Artifact not found'])).kind, 'INFRA');
  assert.strictEqual(classifyLog(log(['Error: read ECONNRESET'])).kind, 'INFRA');
});

test('anything else is UNKNOWN', () => {
  assert.strictEqual(classifyLog(log(['Process completed with exit code 1.'])).kind, 'UNKNOWN');
});

test('ticket keys come from uppercase keys only', () => {
  const pattern = '[A-Z][A-Z0-9]+-\\d+';
  assert.deepStrictEqual(ticketsIn('feature/PROJ-101-x PROJ-101: Add export', pattern), ['PROJ-101']);
  assert.deepStrictEqual(ticketsIn('chore/bump-node-22 fix-123', pattern), []);
});

test('latestChecks keeps only the newest run of each check', () => {
  const checks = latestChecks([
    { __typename: 'CheckRun', name: 'build', workflowName: 'CI', status: 'COMPLETED', conclusion: 'FAILURE', startedAt: '2026-01-01T00:00:00Z', detailsUrl: 'https://github.com/o/r/actions/runs/1/job/9' },
    { __typename: 'CheckRun', name: 'build', workflowName: 'CI', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: '2026-01-02T00:00:00Z', detailsUrl: 'https://github.com/o/r/actions/runs/2/job/9' },
    { __typename: 'StatusContext', context: 'deploy', state: 'PENDING', createdAt: '2026-01-02T00:00:00Z', targetUrl: 'https://ci.example.com/7' },
  ]);
  assert.deepStrictEqual(checks.map(c => [c.name, c.state, c.runId]), [['build', 'SUCCESS', '2'], ['deploy', 'PENDING', null]]);
});

test('actions are ordered by urgency and cover the sample scenarios', () => {
  const items = actions(sample.prs);
  assert.deepStrictEqual(items.map(a => a.urgency), [...items.map(a => a.urgency)].sort());
  const text = items.map(a => `${a.pr.number} ${a.text}`);
  for (const expected of ['412 "unit-tests" failing', '405 merge conflicts', '405 changes requested', '405 rerun triggered', '412 2 unresolved bot', '398 approved, mergeable and green'])
    assert.ok(text.some(t => t.startsWith(expected)), `missing action: ${expected}`);
  assert.ok(!text.some(t => t.startsWith('77 no human reviewer')), 'drafts should not ask for reviewers');
});

test('health reflects failures, pending checks and green PRs', () => {
  assert.deepStrictEqual(sample.prs.map(health), ['bad', 'ok', 'bad', 'warn']);
});

test('render escapes untrusted text and shows errors', () => {
  const data = { ...sample, prs: [{ ...sample.prs[1], title: '<img src=x onerror=alert(1)>' }] };
  const html = render(data, { title: 'T', repos: ['acme/web-app'], refreshSeconds: 60 });
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img src=x'));
  assert.ok(html.includes('Some data could not be loaded'));
});
