import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { CODEX_MODEL_ID } from '../import-domain.ts';
import { MAX_INTERVIEW_MESSAGE_BYTES } from '../interview-domain.ts';
import type { HelperContextPreview, Interview, InterviewWorkspace } from '../interview-domain.ts';
import type { Language } from '../domain.ts';
import { api, errorText } from './api.ts';

type ChatProps = { endpoint: string; shown: boolean } & (
  | { code: { language: Language; source: string }; project?: never }
  | { code?: never; project: {
    activeFile?: string; testOutput?: string; savedRevision: number; saving: boolean; unsavedChanges: boolean;
  } }
);

export function InterviewPanel({ endpoint, code, project, shown }: ChatProps) {
  const isHelper = project !== undefined;
  const role = isHelper ? 'AI helper' : 'Interviewer';
  const conversation = isHelper ? 'chat' : 'interview';
  const [workspace, setWorkspace] = useState<InterviewWorkspace>();
  const [modelChoice, setModelChoice] = useState('');
  const [customModel, setCustomModel] = useState('');
  const [message, setMessage] = useState('');
  const [shareContext, setShareContext] = useState(isHelper);
  const [contextRefresh, setContextRefresh] = useState(0);
  const [contextPreview, setContextPreview] = useState<{
    key: string; info?: HelperContextPreview; error?: string;
  }>();
  const [pending, setPending] = useState<'send' | 'new' | 'check'>();
  const [issue, setIssue] = useState('');
  const log = useRef<HTMLOListElement>(null);
  const active = workspace?.interview;
  const fixedModel = workspace?.fixedModel;
  const model = modelChoice === ':custom' ? customModel.trim() : modelChoice;
  const validModel = Boolean(fixedModel) || modelChoice !== ':custom' || CODEX_MODEL_ID.test(model);
  const activeFile = project?.activeFile;
  const contextKey = project && JSON.stringify([endpoint, activeFile, project.savedRevision, contextRefresh]);
  const preview = contextPreview && contextPreview.key === contextKey ? contextPreview : undefined;
  const needsPreview = Boolean(shown && workspace?.available && shareContext && contextKey && !project?.saving);

  useEffect(() => {
    if (!needsPreview || contextKey === undefined) return;
    let current = true;
    const query = activeFile ? '?activeFile=' + encodeURIComponent(activeFile) : '';
    api<HelperContextPreview>(endpoint + '/context' + query).then(
      (info) => { if (current) setContextPreview({ key: contextKey, info }); },
      (error) => { if (current) setContextPreview({ key: contextKey, error: errorText(error) }); },
    );
    return () => { current = false; };
  }, [needsPreview, endpoint, activeFile, contextKey]);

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
    const sharedProject = shareContext && project ? {
      activeFile, testOutput: project.testOutput || undefined, previewToken: preview?.info?.token,
    } : undefined;
    if (action === 'send' && sharedProject && (project?.saving || !sharedProject.previewToken)) return;
    setPending(action);
    setIssue('');
    try {
      const interview = await api<Interview>(endpoint + (action === 'new' ? '/new' : ''), {
        method: 'POST',
        body: JSON.stringify({
          interviewId: active?.id ?? null,
          model: !fixedModel && (!active || action === 'new') ? model || undefined : undefined,
          ...(action === 'send' && { message, ...(shareContext && (sharedProject ? { project: sharedProject } : { code })) }),
        }),
      });
      setWorkspace({ ...workspace, interview });
      setMessage('');
      if (!isHelper) setShareContext(false);
    } catch (error) {
      setIssue(errorText(error));
      if (action === 'send' && sharedProject) setContextRefresh((count) => count + 1);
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
    <section className="interview-panel" hidden={!shown} aria-label={isHelper ? 'AI helper chat' : 'Technical interviewer'}>
      {issue && <p className="bad" role="alert">{issue}</p>}
      {!workspace && !issue && <p role="status">Loading {conversation}…</p>}
      {(!workspace || !workspace.available) && (workspace || issue) && (
        <div className="actions">
          {workspace && <p className="quiet">Start Practice Room with Codex enabled to send messages.</p>}
          <button type="button" disabled={Boolean(pending)} onClick={() => void checkConnection()}>Check connection</button>
        </div>
      )}
      {workspace && <>
        <div className="interview-settings">
          {fixedModel ? <p className="quiet">{fixedModel.name}</p> : <label>{active ? 'Model for a new ' + conversation : role + ' model'}
            <select value={modelChoice} disabled={Boolean(pending)} onChange={(event) => setModelChoice(event.target.value)}>
              <option value="">Codex default</option>
              {workspace.models.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              <option value=":custom">Enter a model ID</option>
            </select>
          </label>}
          {!fixedModel && modelChoice === ':custom' && <label>Model ID
            <input value={customModel} disabled={Boolean(pending)} maxLength={100} onChange={(event) => setCustomModel(event.target.value)} />
          </label>}
          {active && <button type="button" disabled={Boolean(pending) || !validModel}
            onClick={() => void changeInterview('new')}>New {conversation}</button>}
        </div>
        {active?.messages.length ? (
          <ol className="interview-log" aria-label={isHelper ? 'Helper transcript' : 'Interview transcript'} role="log" ref={log}>
            {active.messages.map((item) => (
              <li key={item.id} className="interview-message">
                <strong>{item.role === 'candidate' ? 'You' : role}</strong>
                {item.sharedCode && <span className="quiet"> · {isHelper ? 'Project context shared' : 'Code shared'}</span>}
                <p>{item.text}</p>
              </li>
            ))}
          </ol>
        ) : <p className="quiet">{isHelper ? 'Ask for a hint, help debugging, or feedback on your changes.'
          : 'Start by explaining how you’d approach this problem.'}</p>}
        <form className="interview-form" onSubmit={send}>
          <label>Message
            <textarea rows={3} value={message} disabled={!workspace.available || Boolean(pending)} maxLength={MAX_INTERVIEW_MESSAGE_BYTES}
              onChange={(event) => setMessage(event.target.value)} />
          </label>
          {project && shareContext && workspace.available && <div className="interview-context quiet" aria-live="polite">
            {preview?.info && !project.saving ? <>
              <p>Focused file {preview.info.activeFile ? <code>{preview.info.activeFile}</code>
                : activeFile ? 'excluded from the snapshot' : 'not selected'}</p>
              <p>{preview.info.fileCount} saved {preview.info.fileCount === 1 ? 'file' : 'files'} included
                {preview.info.omittedFiles > 0 && ` · ${preview.info.omittedFiles} omitted`}</p>
              {preview.info.changedFiles.length > 0 && <details>
                <summary>{preview.info.changedFiles.length} changed {preview.info.changedFiles.length === 1 ? 'file' : 'files'} included</summary>
                <ul>{preview.info.changedFiles.map((path) => <li key={path}><code>{path}</code></li>)}</ul>
              </details>}
              <p>{project.testOutput ? 'Latest test output included' : 'No test output attached'}</p>
            </> : preview?.error && !project.saving ? <>
              <p>{preview.error}</p>
              <button type="button" disabled={Boolean(pending)} onClick={() => setContextRefresh((count) => count + 1)}>
                Refresh context
              </button>
            </> : <p>Checking saved project files…</p>}
            {project.unsavedChanges && <p>Save your edits to include them.</p>}
          </div>}
          <div className="actions">
            <label className="interview-share">
              <input type="checkbox" checked={shareContext} disabled={!workspace.available || Boolean(pending)}
                onChange={(event) => setShareContext(event.target.checked)} />
              {isHelper ? 'Share project context' : 'Include current code'}
            </label>
            <button type="submit" className="primary" disabled={!workspace.available || Boolean(pending) || !message.trim()
              || (!active && !validModel) || Boolean(project && shareContext && (project.saving || !preview?.info))}>Send</button>
            {pending === 'send' && <span className="quiet" role="status">{role} is replying…</span>}
          </div>
        </form>
      </>}
    </section>
  );
}
