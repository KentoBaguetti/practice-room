import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCodexConcurrency } from '../../scripts/codex-concurrency.ts';
import { createApp } from '../../src/server/app.ts';
import { createCodexProvider } from '../../src/server/codex-connection.ts';

const sessionId = '11111111-1111-4111-8111-111111111111';

test('one Codex provider handles catalog, import, and resumable interview requests', async (t) => {
  const requests: Record<string, unknown>[] = [];
  const token = 'a'.repeat(64);
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    let text = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => { text += chunk; });
    socket.on('end', () => {
      const request = JSON.parse(text);
      requests.push(request);
      const response = request.token !== token ? { error: 'Invalid credentials' }
        : request.action === 'status' ? { models: [{ id: 'fixture', name: 'Fixture' }] }
          : request.action === 'complete' ? { result: { ok: true } }
            : { sessionId, error: 'Resume failed.' };
      socket.end(JSON.stringify(response));
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const provider = createCodexProvider({
    PRACTICE_ROOM_CODEX_HOST: '127.0.0.1',
    PRACTICE_ROOM_CODEX_PORT: String((server.address() as AddressInfo).port),
    PRACTICE_ROOM_CODEX_TOKEN: token,
  });
  assert.ok(provider);
  assert.deepEqual(await provider.models(), [{ id: 'fixture', name: 'Fixture' }]);
  assert.deepEqual(await provider.complete('Draft a problem', { description: 'Example' }, 'fixture'), { ok: true });
  assert.deepEqual(await provider.turn({ sessionId, message: 'Continue' }), { sessionId, error: 'Resume failed.' });
  assert.deepEqual(requests.map(({ action }) => action), ['status', 'complete', 'interview']);
  assert.equal(requests[1].model, 'fixture');
  assert.equal(requests[2].sessionId, sessionId);
});

test('bridge permits separate imports and interviews while reserving each resumed session', () => {
  const acquire = createCodexConcurrency();
  const importJob = acquire(false);
  const first = acquire(true, 'first');
  assert.ok(importJob && first);
  assert.equal(acquire(false), undefined);
  assert.equal(acquire(true, 'first'), undefined);
  const second = acquire(true, 'second');
  assert.ok(second);
  assert.equal(acquire(true), undefined);

  first();
  const resumed = acquire(true, 'first');
  assert.ok(resumed);
  first();
  assert.equal(acquire(true, 'first'), undefined);
  assert.equal(acquire(true, 'third'), undefined);
  importJob();
  const nextImport = acquire(false);
  assert.ok(nextImport);
  importJob();
  assert.equal(acquire(false), undefined);
  second();
  resumed();
  nextImport();
});

test('checks configured helper models against the Codex catalog before sending', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-helper-model-'));
  let models = [{ id: 'other', name: 'Other' }];
  const selected: (string | undefined)[] = [];
  const { app } = createApp({
    databasePath: join(directory, 'practice.sqlite'),
    helperModel: 'fixture',
    provider: {
      provider: 'Fixture',
      models: async () => models,
      async complete() { throw new Error('Unexpected draft request'); },
      async turn(input) {
        selected.push(input.model);
        return { sessionId, text: 'Reply' };
      },
    },
  });
  t.after(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const headers = { host: '127.0.0.1:4174', origin: 'http://127.0.0.1:4174' };
  const attempts = '/api/problems/duplicate-notifications/codebase/attempts';
  const attempt = await app.inject({ method: 'POST', url: attempts, headers });
  assert.equal(attempt.statusCode, 201, attempt.body);
  const url = attempts + '/' + attempt.json().id + '/helper';
  const send = () => app.inject({ method: 'POST', url, headers, payload: { interviewId: null, message: 'Help' } });
  const unavailable = (await app.inject({ url, headers })).json();
  assert.equal(unavailable.available, false);
  assert.match(unavailable.unavailableReason, /fixture.*catalog/);
  assert.equal((await send()).statusCode, 503);
  assert.deepEqual(selected, []);

  models = [];
  assert.equal((await app.inject({ url, headers })).json().available, true);
  models = [{ id: 'fixture', name: 'Fixture' }];
  const available = (await app.inject({ url, headers })).json();
  assert.equal(available.available, true);
  assert.deepEqual(available.fixedModel, { id: 'fixture', name: 'Fixture' });
  assert.equal((await send()).statusCode, 200);
  assert.deepEqual(selected, ['fixture']);
});
