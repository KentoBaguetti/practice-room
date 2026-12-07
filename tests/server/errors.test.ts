import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { test } from 'node:test';
import fastify from 'fastify';
import { sendRouteError } from '../../src/server/errors.ts';

test('Fastify client input failures are not logged as server errors', async (t) => {
  const logs: Array<{ level: number }> = [];
  const app = fastify({
    bodyLimit: 16,
    logger: {
      stream: new Writable({
        write(chunk, _encoding, done) {
          logs.push(JSON.parse(chunk.toString()));
          done();
        },
      }),
    },
  });
  t.after(() => app.close());
  app.setErrorHandler(sendRouteError);
  app.post('/input', async () => ({ ok: true }));
  app.get('/error', async () => { throw new Error('Unexpected failure'); });

  const malformed = await app.inject({
    method: 'POST', url: '/input', headers: { 'content-type': 'application/json' }, payload: '{',
  });
  assert.equal(malformed.statusCode, 400);
  const oversized = await app.inject({ method: 'POST', url: '/input', payload: { text: 'x'.repeat(16) } });
  assert.equal(oversized.statusCode, 413);
  assert.equal(logs.some(({ level }) => level >= 50), false);

  const failed = await app.inject({ url: '/error' });
  assert.equal(failed.statusCode, 500);
  assert.ok(logs.some(({ level }) => level >= 50));
});
