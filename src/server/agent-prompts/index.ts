import { readFileSync } from 'node:fs';

function readPrompt(file: string): string {
  const content = readFileSync(new URL(file, import.meta.url), 'utf8').trim();
  if (!content) throw new Error('Agent prompt is empty: ' + file);
  return content;
}

const functionCases = readPrompt('./function-cases.md');

export const agentPrompts = {
  problemDraft: [readPrompt('./problem-draft.md'), functionCases].join('\n\n'),
  testCases: [readPrompt('./test-cases.md'), functionCases].join('\n\n'),
};
