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
    { token: 'keyword', foreground: 'D6AFFF' },
    { token: 'string', foreground: 'BCE0A7' },
    { token: 'comment', foreground: 'A2AFCF' },
    { token: 'number', foreground: 'F3CA9A' },
  ],
  colors: {
    'editor.background': '#182039',
    'editor.foreground': '#EDF0FF',
    'editor.lineHighlightBackground': '#222D4C',
    'editorLineNumber.foreground': '#98A5C8',
    'editorLineNumber.activeForeground': '#FFFFFF',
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
