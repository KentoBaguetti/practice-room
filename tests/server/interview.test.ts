import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Interview, InterviewWorkspace } from '../../src/interview-domain.ts';
import { createApp } from '../../src/server/app.ts';
import type { InterviewAgent, InterviewTurn } from '../../src/server/interview-agent.ts';

const host = '127.0.0.1:4174';
const headers = { host, origin: 'http://' + host };
const url = '/api/problems/min-stack/interview';
const firstId = '83cffaed-1020-466c-9a44-2ea4557dc9b1';
const secondId = '7bafc3ce-04ad-45d9-9072-3f4cbb356066';

function post(app: ReturnType<typeof createApp>['app'], payload: object, suffix = '') {
  return app.inject({ method: 'POST', url: url + suffix, headers, payload });
}

test('resumes the saved Codex session after restart and starts a new one on request', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-interview-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const databasePath = join(directory, 'practice.sqlite');
  const turns: InterviewTurn[] = [];
  const interviewAgent: InterviewAgent = {
    async models() { return [{ id: 'test-model', name: 'Test model' }]; },
    async turn(turn) {
      turns.push(turn);
      return { sessionId: turns.length === 3 ? secondId : firstId, text: 'What happens with duplicates?' };
    },
  };
  const app = createApp({ databasePath, interviewAgent }).app;
  let interviewId: number;
  try {
    const before = (await app.inject({ url, headers })).json<InterviewWorkspace>();
    assert.equal(before.interview, null);
    assert.equal(before.available, true);
    assert.equal(before.models[0].id, 'test-model');
    const first = await post(app, { interviewId: null, model: 'test-model', message: 'I would store the current minimum.' });
    assert.equal(first.statusCode, 200, first.body);
    const interview = first.json<Interview>();
    interviewId = interview.id;
    assert.deepEqual(interview.messages.map(({ role }) => role), ['candidate', 'interviewer']);
    assert.equal('sessionId' in interview, false);
    assert.equal(turns[0].sessionId, undefined);
    assert.equal(turns[0].model, 'test-model');
    assert.match(turns[0].instructions ?? '', /Technical interviewer/);
    assert.match(JSON.stringify(turns[0].problem), /Min Stack/);
    assert.equal('hidden' in (turns[0].problem as object), false);
    assert.equal(turns[0].code, undefined);
  } finally {
    await app.close();
  }

  const reopened = createApp({ databasePath, interviewAgent }).app;
  t.after(() => reopened.close());
  const after = (await reopened.inject({ url, headers })).json<InterviewWorkspace>();
  assert.equal(after.interview?.id, interviewId);
  assert.equal(after.interview?.messages.length, 2);
  const code = { language: 'python', source: 'class MinStack: pass' };
  const followup = await post(reopened, { interviewId, model: 'another-model', message: 'Duplicates keep the same minimum.', code });
  assert.equal(followup.statusCode, 200, followup.body);
  assert.deepEqual(turns[1], {
    sessionId: firstId, model: 'test-model', message: 'Duplicates keep the same minimum.', code,
  });
  assert.equal(followup.json<Interview>().messages[2].sharedCode, true);
  assert.equal(followup.json<Interview>().messages.length, 4);

  const fresh = (await post(reopened, { interviewId }, '/new')).json<Interview>();
  assert.notEqual(fresh.id, interviewId);
  assert.deepEqual(fresh.messages, []);
  assert.equal((await post(reopened, { interviewId, message: 'Old tab' })).statusCode, 409);
  const restarted = await post(reopened, { interviewId: fresh.id, message: 'New approach' });
  assert.equal(restarted.statusCode, 200, restarted.body);
  assert.equal(turns[2].sessionId, undefined);
  assert.equal(restarted.json<Interview>().messages.length, 2);
});

test('blocks duplicate turns and remembers a session ID returned with a failed first turn', async (t) => {
  let complete!: (response: { sessionId: string; error: string }) => void;
  let begin!: () => void;
  const started = new Promise<void>((resolve) => { begin = resolve; });
  const finishing = new Promise<{ sessionId: string; error: string }>((resolve) => { complete = resolve; });
  const turns: InterviewTurn[] = [];
  const app = createApp({
    databasePath: ':memory:',
    interviewAgent: {
      async models() { return []; },
      async turn(turn) {
        turns.push(turn);
        if (turns.length > 1) return { sessionId: firstId, text: 'Continue.' };
        begin();
        return finishing;
      },
    },
  }).app;
  t.after(() => app.close());
  const rejected = await post(app, { interviewId: null, message: ' ' });
  assert.equal(rejected.statusCode, 400);
  const first = post(app, { interviewId: null, message: 'My approach' });
  await started;
  try {
    const { interview } = (await app.inject({ url, headers })).json<InterviewWorkspace>();
    assert.equal((await post(app, { interviewId: interview?.id, message: 'Duplicate' })).statusCode, 409);
    assert.equal((await post(app, { interviewId: interview?.id }, '/new')).statusCode, 409);
    assert.equal((await app.inject({ method: 'DELETE', url: '/api/problems/min-stack', headers })).statusCode, 409);
  } finally {
    complete({ sessionId: firstId, error: 'Codex temporarily failed.' });
    assert.equal((await first).statusCode, 502);
  }

  const { interview } = (await app.inject({ url, headers })).json<InterviewWorkspace>();
  assert.deepEqual(interview?.messages, []);
  const resumed = await post(app, { interviewId: interview?.id, message: 'My approach again' });
  assert.equal(resumed.statusCode, 200, resumed.body);
  assert.equal(turns[1].sessionId, firstId);
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/problems/min-stack', headers })).statusCode, 200);
  assert.equal((await app.inject({ url, headers })).statusCode, 404);
});

test('saves a timed recap in the same transcript and can reopen it offline', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'practice-recap-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const databasePath = join(directory, 'practice.sqlite');
  const turns: InterviewTurn[] = [];
  const recap = JSON.stringify({
    strength: 'You tracked the minimum in constant time.',
    missedEdgeCase: 'Popping a repeated minimum must preserve the earlier copy.',
    practice: 'Trace two equal pushes and one pop.',
  });
  const app = createApp({
    databasePath, provider: null,
    interviewAgent: {
      async models() { return []; },
      async turn(turn) {
        turns.push(turn);
        return { sessionId: firstId, text: turns.length === 1 ? 'How do you handle pop?' : recap };
      },
    },
  }).app;
  let saved: Interview;
  try {
    const first = (await post(app, { interviewId: null, model: 'sample', message: 'I track a minimum per entry.' })).json<Interview>();
    const request = { interviewId: first.id, recapOf: first.messages[1].id, elapsed: '1:02:03' };
    const response = await post(app, request);
    assert.equal(response.statusCode, 200, response.body);
    saved = response.json<Interview>();
    assert.match(turns[1].instructions ?? '', /transcript/);
    assert.deepEqual(turns[1], {
      sessionId: firstId, model: 'sample', message: 'End interview', instructions: turns[1].instructions,
    });
    assert.deepEqual(saved.messages.slice(0, 2), first.messages);
    assert.equal(saved.messages[2].text, 'End interview');
    assert.equal(saved.messages[2].sharedCode, false);
    assert.equal(saved.messages[3].text, [
      '**Interview recap** · 1:02:03 elapsed',
      '**Strength**\nYou tracked the minimum in constant time.',
      '**Missed edge case**\nPopping a repeated minimum must preserve the earlier copy.',
      '**Practice next**\nTrace two equal pushes and one pop.',
    ].join('\n\n'));
    assert.equal((await post(app, request)).statusCode, 409);
    assert.equal((await post(app, { ...request, recapOf: saved.messages[3].id })).statusCode, 409);
    assert.equal(turns.length, 2);
  } finally {
    await app.close();
  }

  const offline = createApp({ databasePath, provider: null }).app;
  t.after(() => offline.close());
  const reopened = (await offline.inject({ url, headers })).json<InterviewWorkspace>();
  assert.equal(reopened.available, false);
  assert.deepEqual(reopened.interview, saved);
});

test('rejects empty or invalid recap requests and retries incomplete feedback without losing the session', async (t) => {
  const replies = ['Why?', 'not JSON', '{"strength":"Good"}', '{"strength":"Clear","missedEdgeCase":"Duplicates","practice":"Trace it"}', 'Continue.'];
  const turns: InterviewTurn[] = [];
  const app = createApp({
    databasePath: ':memory:', provider: null,
    interviewAgent: {
      async models() { return []; },
      async turn(turn) {
        turns.push(turn);
        return { sessionId: firstId, text: replies.shift() };
      },
    },
  }).app;
  t.after(() => app.close());
  assert.equal((await post(app, { interviewId: null, recapOf: 1 })).statusCode, 409);
  const first = (await post(app, { interviewId: null, message: 'I would use a stack.' })).json<Interview>();
  const request = { interviewId: first.id, recapOf: first.messages[1].id };
  assert.equal((await post(app, { ...request, elapsed: '10:60' })).statusCode, 400);
  assert.equal((await post(app, { ...request, code: { language: 'python', source: 'draft' } })).statusCode, 400);
  assert.equal((await post(app, { ...request, message: 'draft' })).statusCode, 400);
  assert.equal(turns.length, 1);
  for (let i = 0; i < 2; i++) {
    assert.equal((await post(app, request)).statusCode, 502);
    assert.deepEqual((await app.inject({ url, headers })).json<InterviewWorkspace>().interview, first);
  }
  const ended = (await post(app, request)).json<Interview>();
  assert.equal(ended.messages.length, 4);
  assert.doesNotMatch(ended.messages[3].text, /elapsed/);
  const followup = await post(app, { interviewId: first.id, message: 'Can we review that?' });
  assert.equal(followup.statusCode, 200);
  assert.deepEqual(turns.at(-1), { sessionId: firstId, model: undefined, message: 'Can we review that?' });
});
