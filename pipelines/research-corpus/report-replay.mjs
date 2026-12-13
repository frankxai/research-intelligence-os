// Run an isolated, synthetic export -> CLI -> Worker -> stdio MCP round trip.
// No cloud services. Only the object store and the Workers crypto extension are adapted.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from './worker/src/index.mjs';
import { sha256, verifyRead } from './report.mjs';

const cwd = fileURLToPath(new URL('.', import.meta.url));
const home = mkdtempSync(join(tmpdir(), 'research-replay-'));
const env = { ...process.env, RESEARCH_HOME: home, RESEARCH_TOKEN: randomUUID() };
const objects = new Map();
const bindings = {
  RESEARCH_TOKEN: env.RESEARCH_TOKEN,
  CORPUS: { get: async key => objects.has(key) ? new Response(objects.get(key)) : null },
};
crypto.subtle.timingSafeEqual ??= timingSafeEqual;
const server = createServer(async (req, res) => {
  try {
    let body = '';
    for await (const chunk of req) body += chunk;
    const request = new Request(env.RESEARCH_URL + req.url, { method: req.method, headers: req.headers, body });
    const reply = await worker.fetch(request, bindings);
    res.writeHead(reply.status, Object.fromEntries(reply.headers));
    res.end(await reply.text());
  } catch {
    res.writeHead(500).end();
  }
});

function bridgeRead(key) {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, ['mcp-bridge.mjs'], { cwd, env, timeout: 10000 }, (err, stdout) => {
      if (err) return reject(err);
      try {
        const { id, result } = JSON.parse(stdout);
        assert.equal(id, 1);
        resolve(result);
      } catch (e) { reject(e); }
    });
    child.stdin.end(JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'research_read', arguments: { key } },
    }) + '\n');
  });
}

const domain = 'ai-for-science';
const key = domain + '/report-example.trial-1.md';
const file = join(home, 'trial-1.md');
const citation = 'https://example.org/study';
const body = '# Synthetic study\n[Trial](' + citation + ')\n' + 'Sample result. '.repeat(1000);
const meta = {
  engine: 'example', report_id: 'trial-1', model: 'fixture-v1', date: '2026-12-13',
  citations: [citation], confidence: 'low', rights: 'internal-only', access: 'private-corpus',
  source_sha256: sha256(body),
};

function measure(command, target, repeats) {
  const path = join(home, 'corpus', target);
  let receipt;
  function run() {
    const out = execFileSync(process.execPath, ['corpus.mjs', ...command], {
      cwd, env, encoding: 'utf8', timeout: 10000,
    });
    if (command[0] === 'import-report') receipt = JSON.parse(out);
    return statSync(path).mtimeMs;
  }
  let previous = run();
  let changed = 0;
  const times = [];
  for (let i = 0; i < repeats; i++) {
    const start = performance.now();
    const next = run();
    times.push(performance.now() - start);
    if (next !== previous) changed++;
    previous = next;
  }
  const median = times.sort((a, b) => a - b)[Math.floor(times.length / 2)];
  console.log(`${command[0]}: ${changed}/${repeats} repeat writes, median ${median.toFixed(1)} ms incl. CLI startup`);
  return { receipt, changed, doc: readFileSync(path, 'utf8') };
}

try {
  writeFileSync(file, body);
  writeFileSync(file + '.json', JSON.stringify(meta));
  console.log(`Synthetic export: ${Buffer.byteLength(body)} bytes, Node ${process.version}`);
  const baseline = measure(['import', file, '--domain', domain, '--kind', 'deep-research', '--engine', 'example'],
    domain + '/example-dr-trial-1.md', 9);
  const replay = measure(['import-report', file, '--domain', domain], key, 9);
  assert.ok(baseline.doc.endsWith(body) && replay.doc.endsWith(body));
  assert.equal(replay.changed, 0);
  assert.equal(replay.receipt.status, 'unchanged');
  objects.set(key, replay.doc);

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  env.RESEARCH_URL = 'http://127.0.0.1:' + server.address().port;
  const result = await bridgeRead(key);
  assert.equal(result.isError, undefined);
  const read = JSON.parse(result.content[0].text);
  assert.deepEqual(verifyRead(replay.receipt, read), meta);
  assert.equal(read.text, replay.doc);
  console.log('PASS  stdio -> loopback Worker /mcp -> research_read (memory store)');
  console.log('PASS  document digest and all 9 provenance fields match');
  assert.equal((await bridgeRead(domain + '/absent.md')).isError, true);
  assert.throws(() => verifyRead(replay.receipt, { ...read, truncated: true }));
  assert.throws(() => verifyRead(replay.receipt, { ...read, text: read.text + 'changed' }));
  assert.throws(() => verifyRead(replay.receipt, { ...read, key: 'other.md' }));
  console.log('PASS  missing, truncated, altered and wrong-key reads rejected');
  console.log('SHA256 ' + replay.receipt.sha256);
} finally {
  if (server.listening) {
    server.close();
    server.closeAllConnections();
    await once(server, 'close');
  }
  rmSync(home, { recursive: true, force: true });
}
