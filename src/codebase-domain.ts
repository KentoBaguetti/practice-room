export const PYTHON_UNITTEST = 'python-unittest';
export const MAX_CODEBASE_FILE_BYTES = 64 * 1024;
export const MAX_CODEBASE_PROJECT_BYTES = 1024 * 1024;

export function isStarterRevision(revision: string) {
  return revision.length <= 100 && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(revision)
    && !revision.endsWith('.') && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(revision);
}

export function isProjectTestFile(path: string) {
  return /^tests\/(?:.*\/)?test_[^/]*\.py$/.test(path);
}
