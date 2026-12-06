import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { CODEX_MODEL_ID } from '../import-domain.ts';
import { MAX_INTERVIEW_MESSAGE_BYTES } from '../interview-domain.ts';
import type { HelperContextPreview, HelperMode, Interview, InterviewWorkspace } from '../interview-domain.ts';
import type { Language } from '../domain.ts';
import { api, errorText } from './api.ts';
import { ChatMessageText } from './chat-markdown.tsx';

const DEBRIEF_PROMPT = 'Let’s wrap up this round. Please give me a structured interview debrief covering codebase navigation, correctness and edge cases, code quality in my diff, AI collaboration (if included), top two improvements, and an overall interview signal.';

type ChatProps = { endpoint: string; shown: boolean } & (
  | { code: { language: Language; source: string }; project?: never }
  | { code?: never; project: {
    kind: 'helper' | 'interviewer';
    activeFile?: string;
    testOutput?: string;
    testOutputStale?: boolean;
    savedRevision: number;
    contextVersion?: number;
    saving: boolean;
    unsavedChanges: boolean;
    files?: string[];
    onSaveFiles?: () => void;
    onOpenFile?: (path: string, line?: number) => void;
    onReply?: () => void;
  } }
);

export function InterviewPanel({ endpoint, code, project, shown }: ChatProps) {
  const isCodebase = project !== undefined;
  const isHelper = project?.kind === 'helper';
  const isCodebaseInterviewer = project?.kind === 'interviewer';
  const role = isHelper ? 'AI helper' : 'Interviewer';
  const conversation = isHelper ? 'chat' : 'interview';
  const [workspace, setWorkspace] = useState<InterviewWorkspace>();
  const [modelChoice, setModelChoice] = useState('');
  const [customModel, setCustomModel] = useState('');
  const [helperMode, setHelperMode] = useState<HelperMode>('assistant');
  const [message, setMessage] = useState('');
  const [shareContext, setShareContext] = useState(isCodebase);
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
  const contextKey = project && JSON.stringify([endpoint, activeFile, project.savedRevision, project.contextVersion ?? 0, contextRefresh]);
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

  async function changeInterview(action: 'send' | 'new', overrideMessage?: string) {
    if (!workspace || pending) return;
    const text = overrideMessage ?? message;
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
          ...(action === 'send' && {
            message: text,
            ...(isHelper && { mode: helperMode }),
            ...(shareContext && (sharedProject ? { project: sharedProject } : { code })),
          }),
        }),
      });
      setWorkspace({ ...workspace, interview });
      if (overrideMessage === undefined) setMessage('');
      if (!isCodebase) setShareContext(false);
      if (action === 'send') project?.onReply?.();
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

  const contextBlocked = Boolean(project && shareContext && (project.saving || !preview?.info));
  const emptyPrompt = isHelper
    ? helperMode === 'hints'
      ? 'Ask for a diagnostic check, hint, or edge-case review without code spoilers.'
      : 'Ask to trace code paths, explain modules, draft targeted snippets or tests, or review your diff.'
    : isCodebaseInterviewer
      ? 'Start by walking through how the relevant part of the codebase works and outlining your plan.'
      : 'Start by explaining how you’d approach this problem.';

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
          {isHelper && <div className="segmented" role="group" aria-label="AI Helper mode">
            <button type="button" aria-pressed={helperMode === 'assistant'} disabled={Boolean(pending)}
              title="Realistic interview AI assistant that explains code, reviews diffs, and drafts targeted snippets when directed"
              onClick={() => setHelperMode('assistant')}>Assistant</button>
            <button type="button" aria-pressed={helperMode === 'hints'} disabled={Boolean(pending)}
              title="Diagnostic hints only without code snippets, pseudocode, or patches"
              onClick={() => setHelperMode('hints')}>Hints only</button>
          </div>}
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
          {isCodebaseInterviewer && active && active.messages.length > 0 && workspace.available && (
            <button type="button" disabled={Boolean(pending) || contextBlocked}
              onClick={() => void changeInterview('send', DEBRIEF_PROMPT)}>Request debrief</button>
          )}
          {active && <button type="button" disabled={Boolean(pending) || !validModel}
            onClick={() => void changeInterview('new')}>New {conversation}</button>}
        </div>
        {active?.messages.length ? (
          <ol className="interview-log" aria-label={isHelper ? 'Helper transcript' : 'Interview transcript'} role="log" ref={log}>
            {active.messages.map((item) => (
              <li key={item.id} className="interview-message">
                <strong>{item.role === 'candidate' ? 'You' : role}</strong>
                {item.sharedCode && <span className="quiet"> · {isCodebase ? 'Project context shared' : 'Code shared'}</span>}
                {item.role === 'interviewer'
                  ? <ChatMessageText text={item.text} projectFiles={project?.files} onOpenFile={project?.onOpenFile} />
                  : <p>{item.text}</p>}
              </li>
            ))}
          </ol>
        ) : <p className="quiet">{emptyPrompt}</p>}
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
              {preview.info.helperTurns !== undefined && preview.info.helperTurns > 0 && (
                <p>AI Helper chat included ({preview.info.helperTurns} {preview.info.helperTurns === 1 ? 'turn' : 'turns'})</p>
              )}
              <p>{project.testOutput
                ? project.testOutputStale ? 'Previous test output included (before latest edits)' : 'Latest test output included'
                : 'No test output attached'}</p>
            </> : preview?.error && !project.saving ? <>
              <p>{preview.error}</p>
              <button type="button" disabled={Boolean(pending)} onClick={() => setContextRefresh((count) => count + 1)}>
                Refresh context
              </button>
            </> : <p>Checking saved project files…</p>}
            {project.unsavedChanges && <p className="interview-unsaved">
              <span>Save your edits to include them.</span>
              {project.onSaveFiles && <button type="button" disabled={project.saving || Boolean(pending)}
                onClick={project.onSaveFiles}>Save files</button>}
            </p>}
          </div>}
          <div className="actions">
            <label className="interview-share">
              <input type="checkbox" checked={shareContext} disabled={!workspace.available || Boolean(pending)}
                onChange={(event) => setShareContext(event.target.checked)} />
              {isCodebase ? 'Share project context' : 'Include current code'}
            </label>
            <button type="submit" className="primary" disabled={!workspace.available || Boolean(pending) || !message.trim()
              || (!active && !validModel) || contextBlocked}>Send</button>
            {pending === 'send' && <span className="quiet" role="status">{role} is replying…</span>}
          </div>
        </form>
      </>}
    </section>
  );
}
