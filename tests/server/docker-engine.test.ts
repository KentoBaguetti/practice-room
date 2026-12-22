import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createDockerEngine, DockerHttpError } from '../../src/server/docker-engine.ts';

const upgrade = 'HTTP/1.1 101 UPGRADED\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n';

function frame(channel: number, data: string) {
  const header = Buffer.alloc(8);
  header[0] = channel;
  header.writeUInt32BE(Buffer.byteLength(data), 4);
  return Buffer.concat([header, Buffer.from(data)]);
}

async function fixture(t: TestContext) {
  // macOS limits Unix socket paths to 104 bytes.
  const root = mkdtempSync('/tmp/practice-engine-');
  const path = join(root, 'docker.sock');
  const server = createServer();
  const engine = createDockerEngine(path);
  t.after(() => {
    engine.close();
    server.close();
    rmSync(root, { recursive: true, force: true });
  });
  server.listen(path);
  await once(server, 'listening');
  return { engine, server };
}

test('Engine JSON requests reuse the socket, encode bodies, and accept empty responses', async (t) => {
  const { engine, server } = await fixture(t);
  let connections = 0;
  server.on('connection', () => connections++);
  server.on('request', async (req, res) => {
    if (req.method === 'DELETE') return res.writeHead(204).end();
    assert.equal(req.url, '/v1.45/containers/create?name=test');
    assert.equal(req.headers['content-type'], 'application/json');
    let body = '';
    for await (const chunk of req) body += chunk;
    res.end(body);
  });
  const body = { Image: 'example', Cmd: ['☀'] };
  assert.deepEqual(await engine.request('POST', '/v1.45/containers/create?name=test', 1000, body), body);
  assert.equal(await engine.request('DELETE', '/v1.45/containers/test?force=1', 1000), undefined);
  assert.equal(connections, 1);
});

test('Engine requests reject bad status codes, malformed or oversized JSON, and stalled responses', async (t) => {
  const { engine, server } = await fixture(t);
  server.on('request', (req, res) => {
    if (req.url === '/missing') res.writeHead(404).end('not found');
    if (req.url === '/bad') res.end('{');
    if (req.url === '/large') res.end('x'.repeat(3 * 1024 ** 2));
    if (req.url === '/stall') res.write('{');
  });
  await assert.rejects(engine.request('GET', '/missing', 1000), (e) => e instanceof DockerHttpError && e.statusCode === 404);
  await assert.rejects(engine.request('GET', '/bad', 1000), /Invalid Docker Engine JSON/);
  await assert.rejects(engine.request('GET', '/large', 1000), /too large/);
  await assert.rejects(engine.request('GET', '/stall', 50));
  await assert.rejects(engine.attach('/missing', 1000), { statusCode: 404 });
});

test('attach preserves upgrade bytes and reads split, multiplexed output after stdin EOF', async (t) => {
  const { engine, server } = await fixture(t);
  server.on('upgrade', (req, stream) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/attach?stdin=1&stdout=1&stderr=1&stream=1');
    assert.equal(req.headers.upgrade, 'tcp');
    const first = frame(1, '📦');
    stream.write(Buffer.concat([Buffer.from(upgrade), first.subarray(0, 5)]));
    let stdin = '';
    stream.on('data', (chunk) => stdin += chunk);
    stream.on('end', () => {
      assert.equal(stdin, 'input\n');
      stream.end(Buffer.concat([first.subarray(5), frame(2, 'error'), frame(1, ''), frame(1, 'ok')]));
    });
  });
  const a = await engine.attach('/attach?stdin=1&stdout=1&stderr=1&stream=1', 1000);
  assert.deepEqual(await a.exchange('input\n'), { stdout: '📦ok', stderr: 'error' });
  await assert.rejects(a.exchange('again'), /already used/);
});

test('attach enforces byte limits across streams, with separate compiler and project stdout budgets', async (t) => {
  const { engine, server } = await fixture(t);
  const stderr = 'x'.repeat(64 * 1024 - 2);
  server.on('upgrade', (_req, stream) => {
    stream.write(upgrade);
    stream.resume();
    stream.on('end', () => stream.end(Buffer.concat([frame(2, stderr), frame(1, 'run')])));
  });
  const exchange = async (limit?: number) => (await engine.attach('/attach', 1000)).exchange('x', limit);
  assert.deepEqual(await exchange(), { stdout: 'ru', stderr, failure: 'output_limit' });
  assert.deepEqual(await exchange(3), { stdout: 'run', stderr });
  assert.deepEqual(await exchange(1), { stdout: 'r', stderr, failure: 'output_limit' });
});

test('attach rejects truncated and malformed frames and cancels stalled streams', async (t) => {
  const { engine, server } = await fixture(t);
  server.on('upgrade', (req, stream) => {
    stream.write(upgrade);
    stream.resume();
    stream.on('end', () => {
      if (req.url === '/partial') stream.end(frame(1, 'msg').subarray(0, 10));
      if (req.url === '/invalid') stream.end(frame(3, 'error'));
      if (req.url === '/stall') stream.write(frame(2, 'partial'));
    });
  });
  const exchange = async (path: string, ms = 1000) => (await engine.attach(path, ms)).exchange('input');
  await assert.rejects(exchange('/partial'), /Truncated/);
  await assert.rejects(exchange('/invalid'), /Invalid/);
  assert.deepEqual(await exchange('/stall', 100), { stdout: '', stderr: 'partial', failure: 'timeout' });
  const a = await engine.attach('/unused', 1000);
  engine.close();
  await assert.rejects(a.exchange('input'), /closed/);
  await assert.rejects(engine.request('GET', '/version', 1000), /closed/);
});

test('closing the client cancels pending HTTP requests and an active exchange', async (t) => {
  const { engine, server } = await fixture(t);
  server.on('upgrade', (_req, stream) => {
    stream.write(upgrade);
    stream.resume();
  });
  const a = await engine.attach('/attach', 1000);
  const exchange = assert.rejects(a.exchange('input'));
  const started = once(server, 'request');
  const queued = Array.from({ length: 12 }, () =>
    assert.rejects(engine.request('POST', '/wait', 1000), { name: 'AbortError' }));
  await started;
  engine.close();
  await Promise.all([exchange, ...queued]);
});
