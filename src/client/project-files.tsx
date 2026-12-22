import { useEffect, useRef, useState } from 'react';
import type { CodebaseChange } from '../domain.ts';
import { errorText } from './api.ts';

type TreeControls = {
  selected: string | null;
  dirtyPaths: Set<string>;
  changedPaths: Map<string, CodebaseChange['status']>;
  busy: boolean;
  open: (file: string) => void;
};

function FileTree({ files, path = '', ...controls }: TreeControls & {
  files: string[]; path?: string; remove: (file: string) => void;
}) {
  const { selected, dirtyPaths, changedPaths, busy, open, remove } = controls;
  const folders = new Map<string, string[]>();
  const leafFiles: string[] = [];
  for (const file of files) {
    const relative = file.slice(path.length);
    const slash = relative.indexOf('/');
    if (slash < 0) {
      leafFiles.push(file);
    } else {
      const folder = relative.slice(0, slash);
      const children = folders.get(folder) ?? [];
      children.push(file);
      folders.set(folder, children);
    }
  }

  return <ul className="project-tree">
    {[...folders].map(([folder, children]) => (
      <li key={folder}>
        <details open>
          <summary className="project-tree-row">
            <span className="project-tree-chevron" aria-hidden="true" />
            <span className="project-tree-folder" aria-hidden="true" />
            <span className="project-tree-label">{folder}</span>
          </summary>
          <FileTree files={children} path={path + folder + '/'} {...controls} />
        </details>
      </li>
    ))}
    {leafFiles.map((file) => (
      <li className="project-file-row" key={file}>
        <button className="plain project-tree-row" title={file} aria-label={'Open ' + file} aria-current={selected === file || undefined}
          onClick={() => open(file)}>
          <span className="project-tree-file" aria-hidden="true" />
          <span className="project-tree-label">{file.slice(path.length)}</span>
          {(changedPaths.has(file) || dirtyPaths.has(file)) && <span className="project-tree-indicators">
            {changedPaths.get(file) === 'added'
              ? <span className="project-change" aria-label="Added file" title="Added file">A</span>
              : changedPaths.has(file) && <span className="project-change" aria-label="Changed from starter" title="Changed from starter">M</span>}
            {dirtyPaths.has(file) && <span className="dirty-dot" title="Unsaved changes" aria-label="Unsaved changes" />}
          </span>}
        </button>
        {changedPaths.get(file) === 'added' && <button type="button" className="plain project-file-action"
          disabled={busy} aria-label={'Delete ' + file} title={'Delete ' + file} onClick={() => remove(file)}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
            <path d="M2 4h12M6 4V2h4v2M4 4l.7 10h6.6L12 4M7 6v6M9 6v6" />
          </svg>
        </button>}
      </li>
    ))}
  </ul>;
}

export function ProjectFiles({ files, updateFile, ...controls }: TreeControls & {
  files: string[];
  updateFile: (operation: 'create' | 'delete', path: string) => Promise<void>;
}) {
  const tree = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [operation, setOperation] = useState<{ remove?: string }>();
  const deleting = operation?.remove;
  const [issue, setIssue] = useState('');

  useEffect(() => {
    const row = tree.current?.querySelector('.project-tree-row[aria-current="true"]');
    if (!row) return;
    for (let folder = row.closest('details'); folder; folder = folder.parentElement?.closest('details') ?? null) {
      folder.open = true;
    }
    row.scrollIntoView({ block: 'nearest' });
  }, [controls.selected]);

  useEffect(() => {
    if (operation) dialog.current?.showModal();
  }, [operation]);

  async function submit(form: HTMLFormElement) {
    if (controls.busy) return;
    const path = deleting ?? String(new FormData(form).get('path')).trim();
    if (!path) return setIssue('Enter a file path.');
    try {
      await updateFile(deleting ? 'delete' : 'create', path);
      dialog.current?.close();
    } catch (error) {
      setIssue(errorText(error));
      dialog.current?.querySelector('input')?.focus();
    }
  }

  return <nav ref={tree} className="project-files" aria-labelledby="project-files-heading">
    <div className="project-files-heading">
      <h3 id="project-files-heading">Project files</h3>
      <span className="quiet project-file-count">{files.length}</span>
      <button type="button" className="plain project-file-action" title="New file" aria-label="New file"
        disabled={controls.busy} onClick={() => setOperation({})}>+</button>
    </div>
    <FileTree files={files} {...controls} remove={(remove) => setOperation({ remove })} />
    {operation && <dialog ref={dialog} className="file-dialog" aria-labelledby="file-dialog-title"
      onCancel={(event) => { if (controls.busy) event.preventDefault(); }}
      onClose={() => { setOperation(undefined); setIssue(''); }}>
      <form onSubmit={(event) => { event.preventDefault(); void submit(event.currentTarget); }}>
        <h2 id="file-dialog-title">{deleting ? 'Delete ' + deleting + '?' : 'New file'}</h2>
        {deleting
          ? <p>This removes the file from this attempt.{controls.dirtyPaths.has(deleting) && ' Unsaved changes will be lost.'}</p>
          : <label>File path<input name="path" placeholder="utils/helpers.py" autoComplete="off" spellCheck={false}
              required disabled={controls.busy} onChange={() => setIssue('')} /></label>}
        {issue && <p role="alert" className="bad">{issue}</p>}
        <div className="actions">
          <button type="button" disabled={controls.busy} onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="submit" className={deleting ? 'danger' : 'primary'} disabled={controls.busy}>
            {deleting ? 'Delete file' : 'Create file'}
          </button>
        </div>
      </form>
    </dialog>}
  </nav>;
}
