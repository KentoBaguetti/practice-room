import { useEffect, useRef } from 'react';
import * as monaco from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/languages/definitions/python/register.js';
import 'monaco-editor/languages/definitions/javascript/register.js';
import 'monaco-editor/languages/definitions/cpp/register.js';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';

import { languages } from '../domain.ts';
import type { Language } from '../domain.ts';

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

monaco.editor.defineTheme('practice-room', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'keyword', foreground: 'C4AFE8' },
    { token: 'string', foreground: 'B8D496' },
    { token: 'comment', foreground: 'A6A0AF' },
    { token: 'number', foreground: '8AC8ED' },
  ],
  colors: {
    'editor.background': '#151517',
    'editor.foreground': '#F4F4F5',
    'editor.lineHighlightBackground': '#242427',
    'editorLineNumber.foreground': '#ABADB4',
    'editorLineNumber.activeForeground': '#F5F5F5',
    'editorCursor.foreground': '#AAC3FF',
    'editor.selectionBackground': '#314365',
    'editor.inactiveSelectionBackground': '#2D2D32',
    'editorBracketHighlight.foreground1': '#AAC3FF',
    'editorBracketHighlight.foreground2': '#C4AFE8',
    'editorBracketHighlight.foreground3': '#91D2CD',
    'editorBracketHighlight.foreground4': '#AAC3FF',
    'editorBracketHighlight.foreground5': '#C4AFE8',
    'editorBracketHighlight.foreground6': '#91D2CD',
  },
});

export function Editor({ initialValue, language, onChange, label, readOnly = false }: {
  initialValue: string; language: Language | 'plaintext'; onChange: (value: string) => void; label?: string; readOnly?: boolean;
}) {
  const instance = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const target = useRef<HTMLDivElement>(null);
  const onEdit = useRef(onChange);
  onEdit.current = onChange;
  const initial = useRef(initialValue);

  useEffect(() => {
    if (!target.current) return;
    const model = monaco.editor.createModel(initial.current, language);
    const editor = monaco.editor.create(target.current, {
      model,
      theme: 'practice-room',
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
    instance.current = editor;
    const subscription = model.onDidChangeContent(() => onEdit.current(model.getValue()));
    return () => {
      subscription.dispose();
      instance.current = null;
      editor.dispose();
      model.dispose();
    };
  }, [language, label]);
  useEffect(() => instance.current?.updateOptions({ readOnly }), [label, language, readOnly]);
  return <div ref={target} className="code-editor" />;
}
