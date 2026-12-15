import { useEffect, useRef } from 'react';
import * as monaco from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/languages/definitions/python/register.js';
import 'monaco-editor/languages/definitions/javascript/register.js';
import 'monaco-editor/languages/definitions/cpp/register.js';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';

import { languages } from '../domain.ts';
import type { Language } from '../domain.ts';
import { observeResolvedTheme } from './theme.ts';

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

export function Editor({ initialValue, language, onChange, onSave, onRun, onRunAll, revealLine, label, readOnly = false }: {
  initialValue: string;
  language: Language | 'plaintext';
  onChange: (value: string) => void;
  onSave?: () => void;
  onRun?: () => void;
  onRunAll?: () => void;
  revealLine?: { line: number; token: number } | null;
  label?: string;
  readOnly?: boolean;
}) {
  const instance = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const target = useRef<HTMLDivElement>(null);
  const onEdit = useRef(onChange);
  onEdit.current = onChange;
  const commands = useRef({ onSave, onRun, onRunAll });
  commands.current = { onSave, onRun, onRunAll };
  const initial = useRef(initialValue);

  useEffect(() => {
    if (!target.current) return;
    const stopTheme = observeResolvedTheme((theme) => monaco.editor.setTheme(theme === 'dark' ? 'vs-dark' : 'vs'));
    const model = monaco.editor.createModel(initial.current, language);
    const editor = monaco.editor.create(target.current, {
      model,
      automaticLayout: true,
      ariaLabel: label ?? (language === 'plaintext' ? 'Text editor' : languages[language].label + ' solution'),
      fontFamily: 'SFMono-Regular, Consolas, monospace',
      fontSize: 14,
      lineHeight: 24,
      tabSize: language === 'javascript' ? 2 : 4,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      wordWrap: 'on',
      padding: { top: 15, bottom: 12 },
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      commands.current.onSave?.();
    });
    const runKey = monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter;
    editor.addCommand(runKey, () => commands.current.onRun?.());
    editor.addCommand(runKey | monaco.KeyMod.Shift, () => commands.current.onRunAll?.());
    instance.current = editor;
    const subscription = model.onDidChangeContent(() => onEdit.current(model.getValue()));
    return () => {
      stopTheme();
      subscription.dispose();
      instance.current = null;
      editor.dispose();
      model.dispose();
    };
  }, [language, label]);
  useEffect(() => instance.current?.updateOptions({ readOnly }), [label, language, readOnly]);
  useEffect(() => {
    const editor = instance.current;
    if (!editor || !revealLine) return;
    const maxLine = editor.getModel()?.getLineCount() ?? revealLine.line;
    const lineNumber = Math.max(1, Math.min(revealLine.line, maxLine));
    editor.revealLineInCenter(lineNumber);
    editor.setPosition({ lineNumber, column: 1 });
    editor.focus();
  }, [revealLine]);
  return <div ref={target} className="code-editor" />;
}

export function DiffEditor({ original, modified, path }: { original: string; modified: string; path: string }) {
  const target = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!target.current) return;
    const stopTheme = observeResolvedTheme((theme) => monaco.editor.setTheme(theme === 'dark' ? 'vs-dark' : 'vs'));
    const language = path.endsWith('.py') ? 'python' : 'plaintext';
    const originalModel = monaco.editor.createModel(original, language);
    const modifiedModel = monaco.editor.createModel(modified, language);
    const editor = monaco.editor.createDiffEditor(target.current, {
      automaticLayout: true,
      readOnly: true,
      originalEditable: false,
      originalAriaLabel: 'Starter version of ' + path,
      modifiedAriaLabel: 'Saved version of ' + path,
      renderSideBySide: false,
      fontFamily: 'SFMono-Regular, Consolas, monospace',
      fontSize: 14,
      lineHeight: 24,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      wordWrap: 'on',
    });
    editor.setModel({ original: originalModel, modified: modifiedModel });
    return () => {
      stopTheme();
      editor.dispose();
      originalModel.dispose();
      modifiedModel.dispose();
    };
  }, [original, modified, path]);

  return <div ref={target} className="code-editor" />;
}
