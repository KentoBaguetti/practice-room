import { readFileSync } from 'node:fs';

function readPrompt(file: string): string {
  const content = readFileSync(new URL(file, import.meta.url), 'utf8').trim();
  if (!content) throw new Error('Agent prompt is empty: ' + file);
  return content;
}

const caseFormats = [readPrompt('./function-cases.md'), readPrompt('./class-cases.md')];

export const agentPrompts = {
  interviewer: readPrompt('./interviewer.md'),
  interviewRecap: readPrompt('./interview-recap.md'),
  codebaseAssistant: readPrompt('./codebase-assistant.md'),
  codebaseHints: readPrompt('./codebase-hints.md'),
  codebaseInterviewer: readPrompt('./codebase-interviewer.md'),
  codebaseDraft: readPrompt('./codebase-draft.md'),
  problemDraft: [readPrompt('./problem-draft.md'), ...caseFormats].join('\n\n'),
  testCases: [readPrompt('./test-cases.md'), ...caseFormats].join('\n\n'),
};
