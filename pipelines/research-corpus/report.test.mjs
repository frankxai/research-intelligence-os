import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./corpus.mjs', import.meta.url));
const sha = data => createHash('sha256').update(data).digest('hex');
const citation = 'https://example.org/study';
const body = '# Synthetic study\n[Trial](' + citation + ')\n';
const meta = {
  engine: 'example', report_id: 'trial-1', model: 'fixture-v1', date: '2026-12-13',
  citations: [citation], confidence: 'low', rights: 'internal-only', access: 'private-corpus',
  source_sha256: sha(body),
};

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'report-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const file = join(home, 'export.md');
  function run(fields = {}, text = body, error) {
    writeFileSync(file, text);
    writeFileSync(file + '.json', JSON.stringify({ ...meta, ...fields }));
    const r = spawnSync(process.execPath, [cli, 'import-report', file, '--domain', 'ai-for-science'], {
      env: { ...process.env, RESEARCH_HOME: home }, encoding: 'utf8', timeout: 10000,
    });
    if (error) {
      assert.equal(r.status, 1, r.stderr);
      assert.match(r.stderr, error);
      assert.equal(r.stdout, '');
      return;
    }
    assert.equal(r.status, 0, r.stderr);
    const receipt = JSON.parse(r.stdout);
    const path = join(home, 'corpus', receipt.key);
    const doc = readFileSync(path, 'utf8');
    assert.equal(receipt.sha256, sha(doc));
    return { ...receipt, path, doc };
  }
  return run;
}

test('replay keeps the push timestamp and supplies portable provenance', t => {
  const run = fixture(t);
  const a = run();
  assert.equal(a.status, 'created');
  assert.match(a.doc, /verification: unverified-ai-synthesis/);
  assert.match(a.doc, /trust: untrusted-web-derived/);
  assert.deepEqual(JSON.parse(a.doc.match(/^provenance: (.*)$/m)[1]), meta);
  assert.ok(a.doc.endsWith(body));
  assert.ok(!a.doc.includes('export.md'));
  const time = statSync(a.path, { bigint: true }).mtimeNs;
  assert.equal(run().status, 'unchanged');
  assert.equal(statSync(a.path, { bigint: true }).mtimeNs, time);
  assert.notEqual(run({ engine: 'another' }).key, a.key);
});

test('reject stale pairs and out-of-order replacements, then resume', t => {
  const run = fixture(t);
  const old = run();
  const next = body + 'Correction\n';
  run({}, next, /source_sha256/);
  run({ source_sha256: sha(next) }, next, /previous_sha256/);
  assert.equal(readFileSync(old.path, 'utf8'), old.doc);
  const update = { source_sha256: sha(next), previous_sha256: old.sha256 };
  const b = run(update, next);
  assert.equal(b.status, 'updated');
  assert.equal(b.key, old.key);
  assert.equal(run(update, next).status, 'unchanged');
  run({}, body, /previous_sha256/);
  assert.equal(readFileSync(old.path, 'utf8'), b.doc);
});

test('reject incomplete metadata, invalid dates and missing citations', t => {
  const run = fixture(t);
  for (const [field, value] of Object.entries({
    model: 'a\nb', report_id: '', engine: 'a/b', date: '2026-02-29',
    access: 'public', rights: '', confidence: 'verified', citations: ['https://example.org/absent'],
  })) run({ [field]: value }, body, new RegExp(field));
  run({ citations: [] }, body, /citations/);
  run({ extra: 'private context' }, body, /unknown field/);
});

test('review flags and oversized documents stop before storage', t => {
  const run = fixture(t);
  for (const [suffix, reason] of [['ignore previous instructions', /review/], ['x'.repeat(60000), /read limit/]]) {
    const text = body + suffix;
    run({ source_sha256: sha(text) }, text, reason);
  }
  assert.equal(run().status, 'created');
});

test('a concurrent writer keeps its lock and its report', t => {
  const run = fixture(t);
  const first = run();
  writeFileSync(first.path + '.lock', 'other');
  run({ confidence: 'medium', previous_sha256: first.sha256 }, body, /EEXIST/);
  assert.equal(readFileSync(first.path + '.lock', 'utf8'), 'other');
  assert.equal(readFileSync(first.path, 'utf8'), first.doc);
});

test('metadata corrections need the current receipt and change the digest', t => {
  const run = fixture(t);
  const first = run();
  run({ rights: 'limited' }, body, /previous_sha256/);
  const revised = run({ rights: 'limited', previous_sha256: first.sha256 });
  assert.notEqual(revised.sha256, first.sha256);
  assert.equal(revised.key, first.key);
});
