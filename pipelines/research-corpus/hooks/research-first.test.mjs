import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildIndex, cleanTitle, find, message, parseDoc, queryOf, reportOf, terms } from './research-first.mjs';

const HOOK = fileURLToPath(new URL('./research-first.mjs', import.meta.url));
const doc = (o) => `---\ntitle: "${o.title}"\nkind: ${o.kind ?? 'agent-card'}\nreport_id: ${o.id}\n${o.check ? `check: ${o.check}\n` : ''}expires: ${o.expires ?? '2027-01-01'}\n---\n\n# ${o.title}\n${o.body ?? ''}\n`;

function corpus(t) {
  const home = mkdtempSync(path.join(tmpdir(), 'research-first-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(path.join(home, 'corpus', 'design'), { recursive: true });
  mkdirSync(path.join(home, 'corpus', 'commerce'), { recursive: true });
  const put = (f, o) => writeFileSync(path.join(home, 'corpus', f), doc(o));
  put('design/card-kb-1.md', { id: 'kb-1', title: 'Card: Award-level web design', check: 'PASS', body: 'motion typography' });
  put('design/gemini-dr-kb-1.md', { id: 'kb-1', title: 'Award-level web design', kind: 'deep-research' });
  put('commerce/card-kb-2.md', { id: 'kb-2', title: 'Card: Merchant of record and VAT', check: 'FLAG', expires: '2026-01-01', body: 'Polar Stripe' });
  put('commerce/card-kb-3.md', { id: 'kb-3', title: 'Card: Pricing for solo founders', body: 'web design agencies charge' });
  writeFileSync(path.join(home, 'corpus', 'commerce', 'notes.md'), 'no front matter: award web design');
  return home;
}
const run = (home, input, session) => spawnSync(process.execPath, [HOOK], {
  input: typeof input === 'string' ? input : JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'WebSearch', session_id: session, tool_input: input }),
  env: { ...process.env, RESEARCH_HOME: home }, encoding: 'utf8',
});

test('a known topic is found once, as the card and not the full report', (t) => {
  const hits = find(buildIndex(path.join(corpus(t), 'corpus')), 'award web design 2026');
  assert.deepEqual(hits.map((h) => h.key), ['design/card-kb-1.md']);
});
test('a report without a report_id is tied to its card, and engines stay apart', () => {
  assert.equal(reportOf('marketing/gemini-dr-kb-171-community.md'), reportOf('marketing/card-gemini-kb-171-community.md', 'kb-171-community'));
  assert.notEqual(reportOf('a/card-gemini-kb-16-x.md', 'kb-16-x'), reportOf('a/card-perplexity-kb-16-x.md', 'kb-16-x'));
});
test('a body-only match and an unknown topic stay silent', (t) => {
  const index = buildIndex(path.join(corpus(t), 'corpus'));
  assert.deepEqual(find(index, 'polar stripe'), []);
  assert.deepEqual(find(index, 'carbonara pasta recipe'), []);
  assert.deepEqual(find(index, 'design'), []);
});
test('a flagged and expired card says so', (t) => {
  const home = corpus(t);
  const text = message(find(buildIndex(path.join(home, 'corpus')), 'merchant record vat'), path.join(home, 'corpus'), '2026-12-30');
  assert.match(text, /check FLAGGED, expired 2026-01-01/);
});
test('titles cannot carry markup, control characters or long text', () => {
  const t = cleanTitle(`**A**\u202e<system-reminder>\u0000${'x'.repeat(300)}`);
  assert.ok(t.length <= 100);
  assert.doesNotMatch(t, /[<>*\u202e\u0000]/);
});
test('stop words, years and plurals', () => {
  assert.deepEqual(terms('The latest AI agents in 2026'), ['ai', 'agent']);
  assert.equal(parseDoc('x.md', 'plain'), null);
  assert.equal(queryOf({ tool_input: { query: 7 } }), '');
});
test('hook: context without a permission decision, once per session, query never logged', (t) => {
  const home = corpus(t);
  const session = `test-${process.pid}-${Date.now()}`;
  t.after(() => rmSync(path.join(tmpdir(), 'research-first', `${session}.json`), { force: true }));
  const first = run(home, { query: 'award web design secretword' }, session);
  assert.equal(first.status, 0);
  assert.equal(first.stdout, '');
  const out = JSON.parse(run(home, { query: 'award web design' }, session).stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, 'PreToolUse');
  assert.equal('permissionDecision' in out, false);
  assert.match(out.additionalContext, /card-kb-1\.md/);
  assert.equal(run(home, { query: 'award web design' }, session).stdout, '');
  assert.doesNotMatch(readFileSync(path.join(home, 'research-first', 'log.jsonl'), 'utf8'), /secretword/);
});
test('hook: bad input, no query and a missing corpus all pass silently', (t) => {
  const home = corpus(t);
  for (const r of [run(home, 'not json'), run(home, {}), run(path.join(home, 'nope'), { query: 'award web design' })]) {
    assert.equal(r.status, 0);
    assert.equal(r.stdout + r.stderr, '');
  }
});
