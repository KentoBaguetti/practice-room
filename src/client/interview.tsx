import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { CODEX_MODEL_ID } from '../import-domain.ts';
import { MAX_INTERVIEW_MESSAGE_BYTES } from '../interview-domain.ts';
import type { Interview, InterviewWorkspace } from '../interview-domain.ts';
import type { Language } from '../domain.ts';
import { api, errorText } from './api.ts';

export function InterviewPanel({ problemId, language, source, shown }: {
  problemId: string;
  language: Language;
  source: string;
  shown: boolean;
}) {
  const endpoint = '/problems/' + encodeURIComponent(problemId) + '/interview';
  const [workspace, setWorkspace] = useState<InterviewWorkspace>();
  const [modelChoice, setModelChoice] = useState('');
  const [customModel, setCustomModel] = useState('');
  const [message, setMessage] = useState('');
  const [shareCode, setShareCode] = useState(false);
  const [pending, setPending] = useState<'send' | 'new' | 'check'>();
  const [issue, setIssue] = useState('');
  const log = useRef<HTMLOListElement>(null);
  const active = workspace?.interview;
  const model = modelChoice === ':custom' ? customModel.trim() : modelChoice;
  const validModel = modelChoice !== ':custom' || CODEX_MODEL_ID.test(model);

  useEffect(() => {
    if (!shown || workspace) return;
    let current = true;
    api<InterviewWorkspace>(endpoint).then(
      (data) => { if (current) setWorkspace(data); },
      (error) => { if (current) setIssue(errorText(error)); },
    );
    return () => { current = false; };
  }, [shown, workspace, endpoint]);

  useEffect(() => {
    if (shown && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [shown, active]);

  async function checkConnection() {
    setIssue('');
    setPending('check');
    try {
      setWorkspace(await api<InterviewWorkspace>(endpoint));
    } catch (error) {
      setIssue(errorText(error));
    } finally {
      setPending(undefined);
    }
  }

  async function changeInterview(action: 'send' | 'new') {
    if (!workspace || pending) return;
    setPending(action);
    setIssue('');
    try {
      const interview = await api<Interview>(endpoint + (action === 'new' ? '/new' : ''), {
        method: 'POST',
        body: JSON.stringify({
          interviewId: active?.id ?? null,
          model: !active || action === 'new' ? model || undefined : undefined,
          ...(action === 'send' && { message, ...(shareCode && { code: { language, source } }) }),
        }),
      });
      setWorkspace({ ...workspace, interview });
      setMessage('');
      setShareCode(false);
    } catch (error) {
      setIssue(errorText(error));
      // A failed first turn can still create a resumable session.
      const latest = await api<InterviewWorkspace>(endpoint).catch(() => undefined);
      if (latest) setWorkspace(latest);
    } finally {
      setPending(undefined);
    }
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (workspace?.available && message.trim() && (active || validModel)) void changeInterview('send');
  }

  return (
    <section className="interview-panel" hidden={!shown} aria-label="Technical interviewer">
      {issue && <p className="bad" role="alert">{issue}</p>}
      {!workspace && !issue && <p role="status">Loading interview…</p>}
      {(!workspace || !workspace.available) && (workspace || issue) && (
        <div className="actions">
          {workspace && <p className="quiet">Start Practice Room with Codex enabled to send messages.</p>}
          <button type="button" disabled={Boolean(pending)} onClick={() => void checkConnection()}>Check connection</button>
        </div>
      )}
      {workspace && <>
        <div className="interview-settings">
          <label>{active ? 'Model for a new interview' : 'Interviewer model'}
            <select value={modelChoice} disabled={Boolean(pending)} onChange={(event) => setModelChoice(event.target.value)}>
              <option value="">Codex default</option>
              {workspace.models.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              <option value=":custom">Enter a model ID</option>
            </select>
          </label>
          {modelChoice === ':custom' && <label>Model ID
            <input value={customModel} disabled={Boolean(pending)} maxLength={100} onChange={(event) => setCustomModel(event.target.value)} />
          </label>}
          {active && <button type="button" disabled={Boolean(pending) || !validModel}
            onClick={() => void changeInterview('new')}>New interview</button>}
        </div>
        {active?.messages.length ? (
          <ol className="interview-log" aria-label="Interview transcript" role="log" ref={log}>
            {active.messages.map((item) => (
              <li key={item.id} className="interview-message">
                <strong>{item.role === 'candidate' ? 'You' : 'Interviewer'}</strong>
                {item.sharedCode && <span className="quiet"> · Code shared</span>}
                <p>{item.text}</p>
              </li>
            ))}
          </ol>
        ) : <p className="quiet">Start by explaining how you’d approach this problem.</p>}
        <form className="interview-form" onSubmit={send}>
          <label>Message
            <textarea rows={3} value={message} disabled={!workspace.available || Boolean(pending)} maxLength={MAX_INTERVIEW_MESSAGE_BYTES}
              onChange={(event) => setMessage(event.target.value)} />
          </label>
          <div className="actions">
            <label className="interview-share">
              <input type="checkbox" checked={shareCode} disabled={!workspace.available || Boolean(pending)}
                onChange={(event) => setShareCode(event.target.checked)} />
              Include current code
            </label>
            <button type="submit" className="primary" disabled={!workspace.available || Boolean(pending) || !message.trim() || (!active && !validModel)}>Send</button>
            {pending === 'send' && <span className="quiet" role="status">Interviewer is replying…</span>}
          </div>
        </form>
      </>}
    </section>
  );
}
