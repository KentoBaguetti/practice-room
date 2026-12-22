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
    databasePath, importAgent: null, helperModel: '',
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
  assert.match(turns[0].instructions!, /AI Coding Assistant \(Technical Interview Environment\)/);
  assert.match(turns[0].instructions!, /path:line/);
  assert.match(turns[0].instructions!, /You cannot edit files, run commands or tests/);
  assert.equal(turns[0].model, AI_HELPER_MODEL.id);
  assert.equal(firstReply.json().model, AI_HELPER_MODEL.id);
  assert.equal(turns[0].projectContext?.activeFile, worker);
  assert.equal(turns[0].projectContext?.files[0].path, worker);
  assert.equal(turns[0].projectContext?.files[0].source, '# attempt one');
  assert.match(turns[0].projectContext?.files[0].diff ?? '', /-.*delivery\.send/);
  assert.equal(turns[0].projectContext?.files.length, 4);
  assert.equal(turns[0].projectContext?.unchangedFiles, undefined);
  assert.equal(turns[0].projectContext?.files.some(({ path }) => path === 'outside.sqlite'), false);
  assert.equal(turns[0].projectContext?.testOutput, 'Retry failed.');

  const invalidMode = await app.inject({
    method: 'POST', url: helper, headers, payload: { interviewId, message: 'Hint?', mode: 'invalid' },
  });
  assert.equal(invalidMode.statusCode, 400);

  const hintsFollowup = await app.inject({
    method: 'POST', url: helper, headers,
    payload: { interviewId, message: 'Give me a smaller hint.', mode: 'hints', project: { activeFile: worker, previewToken: preview.token } },
  });
  assert.equal(hintsFollowup.statusCode, 200, hintsFollowup.body);
  assert.equal(turns[1].sessionId, firstSession);
  assert.equal(turns[1].model, AI_HELPER_MODEL.id);
  assert.match(turns[1].instructions!, /Hints only/);
  assert.match(turns[1].instructions!, /Do not provide solutions, code snippets to implement, pseudocode, patches/);
  assert.equal(turns[1].problem, undefined);
  assert.deepEqual(turns[1].projectContext?.files.map(({ path }) => path), [worker]);
  assert.equal(turns[1].projectContext?.unchangedFiles?.length, 3);
  assert.equal(hintsFollowup.json().messages.length, 4);

  const followupWithoutContext = await app.inject({
    method: 'POST', url: first + '/helper', headers, payload: { interviewId, message: 'Follow-up without context.' },
  });
  assert.equal(followupWithoutContext.statusCode, 200);
  assert.equal(turns[2].projectContext, undefined);
  assert.match(turns[2].instructions!, /AI Coding Assistant/);

  assert.equal((await app.inject({ url: second + '/helper', headers })).json().interview, null);
  const secondReply = await app.inject({
    method: 'POST', url: second + '/helper', headers,
    payload: { ...question, project: { activeFile: worker } },
  });
  assert.equal(secondReply.statusCode, 200);
  assert.notEqual(secondReply.json().id, interviewId);
  assert.equal(turns[3].sessionId, undefined);
  assert.match(turns[3].projectContext?.files[0].source ?? '', /delivery.send/);
  assert.equal(turns[3].projectContext?.files[0].diff, undefined);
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
  assert.equal(turns[4].sessionId, oldSessionId);
  assert.equal(turns[4].model, AI_HELPER_MODEL.id);
  assert.equal((await app.inject({ url: oldHelper, headers })).json().interview.model, AI_HELPER_MODEL.id);

  const fresh = await app.inject({
    method: 'POST', url: oldHelper + '/new', headers, payload: { interviewId: oldSession.id },
  });
  assert.equal(fresh.statusCode, 200, fresh.body);
  assert.equal(fresh.json().model, AI_HELPER_MODEL.id);
});

test('supports a separate codebase interviewer on all attempts with isolated state, contract constraints, and helper transcript', async (t) => {
  const data = mkdtempSync(join(tmpdir(), 'practice-codebase-interviewer-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const databasePath = join(data, 'practice.sqlite');
  const store = openStore(databasePath);
  store.addProblem({
    id: 'solo-project', title: 'Solo', statement: 'Solve on your own.', difficulty: 'Medium',
    topics: [], constraints: ['Keep existing callers working.'], examples: [], hidden: [], starters: {},
    inputFormat: 'A job dict.', outputFormat: 'None.',
    starterProject: { directory: 'duplicate-notifications', revision: 'v1', aiAssisted: false },
  });
  store.close();

  const turns: InterviewTurn[] = [];
  const sessionIds = [
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    '33333333-3333-4333-8333-333333333333',
  ];
  let nextSession = 0;
  const app = createApp({
    databasePath, importAgent: null, helperModel: '',
    interviewAgent: {
      models: async () => [{ id: 'fixture-model', name: 'Fixture model' }],
      async turn(input) {
        turns.push(input);
        return { sessionId: input.sessionId ?? sessionIds[nextSession++], text: 'Walk me through your plan.' };
      },
    },
  }).app;
  t.after(() => app.close());
  const headers = { host: '127.0.0.1:4174', origin: 'http://127.0.0.1:4174' };

  const soloWorkspace = (await app.inject({ url: '/api/problems/solo-project', headers })).json();
  assert.deepEqual(soloWorkspace.problem.constraints, ['Keep existing callers working.']);
  assert.equal(soloWorkspace.problem.inputFormat, 'A job dict.');
  assert.equal(soloWorkspace.problem.outputFormat, 'None.');

  const soloAttempt = (await app.inject({ method: 'POST', url: '/api/problems/solo-project/codebase/attempts', headers })).json().id as string;
  const soloInterviewer = `/api/problems/solo-project/codebase/attempts/${soloAttempt}/interviewer`;
  const soloAvailable = (await app.inject({ url: soloInterviewer, headers })).json();
  assert.equal(soloAvailable.available, true);
  assert.equal(soloAvailable.fixedModel, undefined);
  assert.deepEqual(soloAvailable.models, [{ id: 'fixture-model', name: 'Fixture model' }]);

  const rejectedMode = await app.inject({
    method: 'POST', url: soloInterviewer, headers, payload: { interviewId: null, message: 'Hi', mode: 'hints' },
  });
  assert.equal(rejectedMode.statusCode, 400);

  const soloReply = await app.inject({
    method: 'POST', url: soloInterviewer, headers,
    payload: { interviewId: null, model: 'fixture-model', message: 'I will trace worker.py first.', project: { activeFile: 'notifications/worker.py' } },
  });
  assert.equal(soloReply.statusCode, 200, soloReply.body);
  assert.match(turns[0].instructions ?? '', /Technical Interviewer \(Codebase Round\)/);
  assert.equal(turns[0].model, 'fixture-model');
  assert.deepEqual((turns[0].problem as { constraints?: string[] }).constraints, ['Keep existing callers working.']);
  assert.equal(turns[0].projectContext?.helperTranscript, undefined);

  // On an AI-assisted attempt, helper and interviewer keep separate conversations and interviewer sees helper transcript.
  const assistedAttempt = (await app.inject({
    method: 'POST', url: '/api/problems/duplicate-notifications/codebase/attempts', headers,
  })).json().id as string;
  const helperUrl = `/api/problems/duplicate-notifications/codebase/attempts/${assistedAttempt}/helper`;
  const interviewerUrl = `/api/problems/duplicate-notifications/codebase/attempts/${assistedAttempt}/interviewer`;
  const workerFocus = '?activeFile=' + encodeURIComponent('notifications/worker.py');

  const beforeHelperPreview = (await app.inject({
    url: interviewerUrl + '/context' + workerFocus, headers,
  })).json<HelperContextPreview>();
  assert.equal(beforeHelperPreview.helperTurns, 0);

  const helperTurn = await app.inject({
    method: 'POST', url: helperUrl, headers,
    payload: { interviewId: null, message: 'Where are deliveries recorded?' },
  });
  assert.equal(helperTurn.statusCode, 200, helperTurn.body);

  // A preview taken before the helper turn cannot authorize sending the newly added transcript.
  const staleInterviewerTurn = await app.inject({
    method: 'POST', url: interviewerUrl, headers,
    payload: {
      interviewId: null, model: 'fixture-model', message: 'Ready for debrief.',
      project: { activeFile: 'notifications/worker.py', previewToken: beforeHelperPreview.token },
    },
  });
  assert.equal(staleInterviewerTurn.statusCode, 409);

  const interviewerPreview = (await app.inject({
    url: interviewerUrl + '/context' + workerFocus, headers,
  })).json<HelperContextPreview>();
  assert.equal(interviewerPreview.helperTurns, 1);

  const interviewerTurn = await app.inject({
    method: 'POST', url: interviewerUrl, headers,
    payload: {
      interviewId: null, model: 'fixture-model', message: 'Ready for debrief.',
      project: { activeFile: 'notifications/worker.py', previewToken: interviewerPreview.token },
    },
  });
  assert.equal(interviewerTurn.statusCode, 200, interviewerTurn.body);
  assert.notEqual(interviewerTurn.json().id, helperTurn.json().id);
  assert.equal(turns[2].projectContext?.helperTranscript?.length, 2);
  assert.equal(turns[2].projectContext?.helperTranscript?.[0].text, 'Where are deliveries recorded?');

  for (const url of [helperUrl, interviewerUrl]) {
    const { interview } = (await app.inject({ url, headers })).json();
    const recap = await app.inject({
      method: 'POST', url, headers, payload: { interviewId: interview.id, recapOf: interview.messages.at(-1).id },
    });
    assert.equal(recap.statusCode, 400);
  }
  assert.equal(turns.length, 3);

  // Helper conversation remains unaffected by interviewer turns.
  const helperState = (await app.inject({ url: helperUrl, headers })).json();
  assert.equal(helperState.interview.messages.length, 2);
});

test('re-sends a reverted file on follow-up turns and matches helperTurns to the bounded transcript', async (t) => {
  const data = mkdtempSync(join(tmpdir(), 'practice-context-accuracy-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const databasePath = join(data, 'practice.sqlite');

  const turns: InterviewTurn[] = [];
  const sessions = [
    '44444444-4444-4444-8444-444444444444',
    '55555555-5555-4555-8555-555555555555',
  ];
  let nextSession = 0;
  let replyText = 'Short reply.';
  let failNextTurn = false;
  const app = createApp({
    databasePath, importAgent: null, helperModel: '',
    interviewAgent: {
      models: async () => [{ id: 'fixture-model', name: 'Fixture model' }],
      async turn(input) {
        turns.push(input);
        const sessionId = input.sessionId ?? sessions[nextSession++];
        if (failNextTurn) {
          failNextTurn = false;
          return { sessionId, error: 'Codex timed out after receiving context.' };
        }
        return { sessionId, text: replyText };
      },
    },
  }).app;
  t.after(() => app.close());
  const headers = { host: '127.0.0.1:4174', origin: 'http://127.0.0.1:4174' };
  const attemptId = (await app.inject({
    method: 'POST', url: '/api/problems/duplicate-notifications/codebase/attempts', headers,
  })).json().id as string;
  const attemptUrl = `/api/problems/duplicate-notifications/codebase/attempts/${attemptId}`;
  const helperUrl = attemptUrl + '/helper';
  const interviewerUrl = attemptUrl + '/interviewer';
  const worker = 'notifications/worker.py';
  const delivery = 'notifications/delivery.py';

  const originalWorker = (await app.inject({
    url: attemptUrl + '/file?path=' + encodeURIComponent(worker), headers,
  })).json().source as string;

  // Turn 1: edit worker.py and share context.
  await app.inject({
    method: 'PUT', url: attemptUrl + '/file?path=' + encodeURIComponent(worker), headers,
    payload: { source: '# temporary edit\n' },
  });
  const first = await app.inject({
    method: 'POST', url: helperUrl, headers,
    payload: { interviewId: null, message: 'Check my edit.', project: { activeFile: worker } },
  });
  assert.equal(first.statusCode, 200, first.body);
  const helperId = first.json().id as number;

  // Revert worker.py back to starter and focus delivery.py on Turn 2.
  await app.inject({
    method: 'PUT', url: attemptUrl + '/file?path=' + encodeURIComponent(worker), headers,
    payload: { source: originalWorker },
  });
  const reverted = await app.inject({
    method: 'POST', url: helperUrl, headers,
    payload: { interviewId: helperId, message: 'I reverted worker.py.', project: { activeFile: delivery } },
  });
  assert.equal(reverted.statusCode, 200, reverted.body);
  const secondPaths = turns[1].projectContext?.files.map(({ path }) => path) ?? [];
  assert.ok(secondPaths.includes(worker), 'reverted file must be re-sent instead of omitted');
  assert.equal(turns[1].projectContext?.files.find(({ path }) => path === worker)?.source, originalWorker);
  assert.equal(turns[1].projectContext?.unchangedFiles?.includes(worker) ?? false, false);

  // Turn 3 with no further changes can now treat worker.py as unchanged.
  const settled = await app.inject({
    method: 'POST', url: helperUrl, headers,
    payload: { interviewId: helperId, message: 'Still looking at delivery.py.', project: { activeFile: delivery } },
  });
  assert.equal(settled.statusCode, 200, settled.body);
  assert.equal(turns[2].projectContext?.files.map(({ path }) => path).includes(worker), false);
  assert.ok(turns[2].projectContext?.unchangedFiles?.includes(worker));

  // Turn 4 fails (502) after receiving an edited worker.py; reverting before Turn 5 must send a fresh snapshot.
  await app.inject({
    method: 'PUT', url: attemptUrl + '/file?path=' + encodeURIComponent(worker), headers,
    payload: { source: '# failed-turn edit\n' },
  });
  failNextTurn = true;
  const failedTurn = await app.inject({
    method: 'POST', url: helperUrl, headers,
    payload: { interviewId: helperId, message: 'Check failed edit.', project: { activeFile: worker } },
  });
  assert.equal(failedTurn.statusCode, 502);
  await app.inject({
    method: 'PUT', url: attemptUrl + '/file?path=' + encodeURIComponent(worker), headers,
    payload: { source: originalWorker },
  });
  const recovered = await app.inject({
    method: 'POST', url: helperUrl, headers,
    payload: { interviewId: helperId, message: 'Reverted after error.', project: { activeFile: delivery } },
  });
  assert.equal(recovered.statusCode, 200, recovered.body);
  assert.equal(turns[4].projectContext?.unchangedFiles, undefined);
  assert.equal(turns[4].projectContext?.files.find(({ path }) => path === worker)?.source, originalWorker);

  // If the latest helper turn exceeds the 8 KiB transcript budget, preview reports 0 turns and send attaches none.
  replyText = 'x'.repeat(9 * 1024);
  const oversized = await app.inject({
    method: 'POST', url: helperUrl, headers,
    payload: { interviewId: helperId, message: 'Give a huge reply.' },
  });
  assert.equal(oversized.statusCode, 200, oversized.body);

  const preview = (await app.inject({
    url: interviewerUrl + '/context?activeFile=' + encodeURIComponent(delivery), headers,
  })).json<HelperContextPreview>();
  assert.equal(preview.helperTurns, 0);

  const interviewed = await app.inject({
    method: 'POST', url: interviewerUrl, headers,
    payload: {
      interviewId: null, model: 'fixture-model', message: 'Review my state.',
      project: { activeFile: delivery, previewToken: preview.token },
    },
  });
  assert.equal(interviewed.statusCode, 200, interviewed.body);
  assert.equal(turns[6].projectContext?.helperTranscript, undefined);
});
