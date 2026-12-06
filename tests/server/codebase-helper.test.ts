import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../../src/server/app.ts';
import { AI_HELPER_MODEL } from '../../src/interview-domain.ts';
import type { HelperContextPreview } from '../../src/interview-domain.ts';
import type { InterviewTurn } from '../../src/server/interview-agent.ts';
import { openStore } from '../../src/server/store.ts';

test('limits helper access to enabled attempts and resumes each attempt with its own saved context', async (t) => {
  const data = mkdtempSync(join(tmpdir(), 'practice-helper-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const databasePath = join(data, 'practice.sqlite');
  const store = openStore(databasePath);
  store.addProblem({
    id: 'solo-project', title: 'Solo', statement: 'Solve on your own.', difficulty: 'Easy',
    topics: [], constraints: [], examples: [], hidden: [], starters: {}, inputFormat: '', outputFormat: '',
    starterProject: { directory: 'duplicate-notifications', revision: 'v1', aiAssisted: false },
  });
  store.close();

  const firstSession = '14d6ad79-5a77-41a0-bc8a-5131544a222e';
  const secondSession = '02c58d20-6559-451f-b296-faf8f6bbd0de';
  const turns: InterviewTurn[] = [];
  const app = createApp({
    databasePath, importAgent: null,
    interviewAgent: {
      models: async () => [{ id: 'fixture-model', name: 'Fixture model' }],
      async turn(input) {
        turns.push(input);
        return {
          sessionId: input.sessionId ?? (turns.length === 1 ? firstSession : secondSession),
          text: 'Check how the delivery service handles retries.',
        };
      },
    },
  }).app;
  t.after(() => app.close());
  const headers = { host: '127.0.0.1:4174', origin: 'http://127.0.0.1:4174' };
  const attempts = '/api/problems/duplicate-notifications/codebase/attempts';
  const soloAttempts = '/api/problems/solo-project/codebase/attempts';
  async function start(url: string) {
    const response = await app.inject({ method: 'POST', url, headers });
    assert.equal(response.statusCode, 201, response.body);
    return response.json().id as string;
  }
  const firstId = await start(attempts);
  const secondId = await start(attempts);
  const soloId = await start(soloAttempts);
  const first = attempts + '/' + firstId;
  const second = attempts + '/' + secondId;
  const solo = soloAttempts + '/' + soloId + '/helper';
  assert.equal((await app.inject({ url: solo, headers })).statusCode, 404);
  assert.equal((await app.inject({ method: 'POST', url: solo, headers, payload: { interviewId: null, message: 'Help' } })).statusCode, 404);
  assert.equal((await app.inject({ url: attempts + '/' + soloId + '/helper', headers })).statusCode, 404);
  assert.equal((await app.inject({ url: '/api/problems/duplicate-notifications/interview', headers })).statusCode, 404);

  const worker = 'notifications/worker.py';
  const helper = first + '/helper';
  const contextUrl = helper + '/context?activeFile=' + encodeURIComponent(worker);
  const beforeSave = (await app.inject({ url: contextUrl, headers })).json<HelperContextPreview>();
  assert.deepEqual(beforeSave.changedFiles, []);
  assert.equal((await app.inject({ url: solo + '/context', headers })).statusCode, 404);
  const saved = await app.inject({
    method: 'PUT', url: first + '/file?path=' + encodeURIComponent(worker), headers, payload: { source: '# attempt one' },
  });
  assert.equal(saved.statusCode, 200);
  symlinkSync(databasePath, join(data, 'codebase-attempts', firstId, 'outside.sqlite'));
  writeFileSync(join(data, 'codebase-attempts', firstId, 'oversized.txt'), 'x'.repeat(17 * 1024));
  const question = { interviewId: null, message: 'How do I debug this?' };
  const previewResponse = await app.inject({ url: contextUrl, headers });
  assert.equal(previewResponse.statusCode, 200);
  assert.doesNotMatch(previewResponse.body, /attempt one|delivery.send|outside.sqlite/);
  const preview = previewResponse.json<HelperContextPreview>();
  assert.equal(preview.activeFile, worker);
  assert.equal(preview.fileCount, 4);
  assert.equal(preview.omittedFiles, 1);
  assert.deepEqual(preview.changedFiles, [worker]);
  const omittedFocus = await app.inject({ url: helper + '/context?activeFile=oversized.txt', headers });
  assert.equal(omittedFocus.json<HelperContextPreview>().activeFile, null);
  const stale = await app.inject({
    method: 'POST', url: helper, headers,
    payload: { ...question, project: { activeFile: worker, previewToken: beforeSave.token } },
  });
  assert.equal(stale.statusCode, 409);
  assert.equal(turns.length, 0);
  const availability = (await app.inject({ url: helper, headers })).json();
  assert.deepEqual(availability.models, [AI_HELPER_MODEL]);
  assert.deepEqual(availability.fixedModel, AI_HELPER_MODEL);
  for (const url of [helper, helper + '/new']) {
    const rejected = await app.inject({ method: 'POST', url, headers, payload: { ...question, model: 'fixture-model' } });
    assert.equal(rejected.statusCode, 400);
  }
  assert.equal(turns.length, 0);
  const firstReply = await app.inject({
    method: 'POST', url: helper, headers,
    payload: { ...question, project: { activeFile: worker, testOutput: 'Retry failed.', previewToken: preview.token } },
  });
  assert.equal(firstReply.statusCode, 200, firstReply.body);
  const interviewId = firstReply.json().id;
  assert.equal(firstReply.json().messages[0].sharedCode, true);
  assert.match(turns[0].instructions!, /AI Assisted codebase exercises/);
  assert.match(turns[0].instructions!, /exact file, line/);
  assert.match(turns[0].instructions!, /Do not provide solutions, code snippets to implement, pseudocode, patches/);
  assert.match(turns[0].instructions!, /Do not edit files, run commands or tests/);
  assert.equal(turns[0].model, AI_HELPER_MODEL.id);
  assert.equal(firstReply.json().model, AI_HELPER_MODEL.id);
  assert.equal(turns[0].projectContext?.activeFile, worker);
  assert.equal(turns[0].projectContext?.files[0].path, worker);
  assert.equal(turns[0].projectContext?.files[0].source, '# attempt one');
  assert.match(turns[0].projectContext?.files[0].starterSource ?? '', /delivery.send/);
  assert.equal(turns[0].projectContext?.files.some(({ path }) => path === 'outside.sqlite'), false);
  assert.equal(turns[0].projectContext?.testOutput, 'Retry failed.');

  const followup = await app.inject({
    method: 'POST', url: first + '/helper', headers, payload: { interviewId, message: 'Give me a smaller hint.' },
  });
  assert.equal(followup.statusCode, 200);
  assert.equal(turns[1].sessionId, firstSession);
  assert.equal(turns[1].model, AI_HELPER_MODEL.id);
  assert.equal(turns[1].instructions, turns[0].instructions);
  assert.equal(turns[1].problem, undefined);
  assert.equal(turns[1].projectContext, undefined);
  assert.equal(followup.json().messages.length, 4);

  assert.equal((await app.inject({ url: second + '/helper', headers })).json().interview, null);
  const secondReply = await app.inject({
    method: 'POST', url: second + '/helper', headers,
    payload: { ...question, project: { activeFile: worker } },
  });
  assert.equal(secondReply.statusCode, 200);
  assert.notEqual(secondReply.json().id, interviewId);
  assert.equal(turns[2].sessionId, undefined);
  assert.match(turns[2].projectContext?.files[0].source ?? '', /delivery.send/);
  assert.equal((await app.inject({ url: first + '/helper', headers })).json().interview.id, interviewId);

  const oldAttempt = await start(attempts);
  const oldStore = openStore(databasePath);
  const oldSession = oldStore.interviews.create('duplicate-notifications', 'fixture-model', oldAttempt);
  const oldSessionId = '04c5969f-a44c-4c32-a5ad-e1c3696e819b';
  oldStore.interviews.bind(oldSession.id, oldSessionId);
  oldStore.close();
  const oldHelper = attempts + '/' + oldAttempt + '/helper';
  const upgraded = await app.inject({
    method: 'POST', url: oldHelper, headers, payload: { interviewId: oldSession.id, message: 'What next?' },
  });
  assert.equal(upgraded.statusCode, 200, upgraded.body);
  assert.equal(upgraded.json().id, oldSession.id);
  assert.equal(upgraded.json().model, AI_HELPER_MODEL.id);
  assert.equal(turns[3].sessionId, oldSessionId);
  assert.equal(turns[3].model, AI_HELPER_MODEL.id);
  assert.equal((await app.inject({ url: oldHelper, headers })).json().interview.model, AI_HELPER_MODEL.id);

  const fresh = await app.inject({
    method: 'POST', url: oldHelper + '/new', headers, payload: { interviewId: oldSession.id },
  });
  assert.equal(fresh.statusCode, 200, fresh.body);
  assert.equal(fresh.json().model, AI_HELPER_MODEL.id);
});
