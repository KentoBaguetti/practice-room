export function unifiedDiff(path: string, original: string, modified: string, contextLines = 3): string | undefined {
  if (original === modified) return undefined;
  const before = splitLines(original);
  const after = splitLines(modified);

  // Guard against quadratic LCS work on very large files; fall back to a single hunk.
  if (before.length * after.length > 250_000) {
    return formatSingleHunk(path, before, after);
  }

  const edits = diffLines(before, after);
  const hunks = groupHunks(edits, contextLines);
  if (!hunks.length) return undefined;

  const lines = [`--- a/${path}`, `+++ b/${path}`];
  for (const hunk of hunks) {
    lines.push(`@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`);
    for (const edit of hunk.edits) {
      lines.push((edit.type === 'equal' ? ' ' : edit.type === 'delete' ? '-' : '+') + edit.line);
    }
  }
  return lines.join('\n');
}

function splitLines(text: string): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

type Edit = { type: 'equal' | 'delete' | 'insert'; line: string; oldLine: number; newLine: number };

function diffLines(before: string[], after: string[]): Edit[] {
  const m = before.length;
  const n = after.length;
  const width = n + 1;
  const dp = new Uint32Array((m + 1) * width);

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i * width + j] = before[i] === after[j]
        ? dp[(i + 1) * width + (j + 1)] + 1
        : Math.max(dp[(i + 1) * width + j], dp[i * width + (j + 1)]);
    }
  }

  const edits: Edit[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (before[i] === after[j]) {
      edits.push({ type: 'equal', line: before[i], oldLine: i + 1, newLine: j + 1 });
      i++;
      j++;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + (j + 1)]) {
      edits.push({ type: 'delete', line: before[i], oldLine: i + 1, newLine: j + 1 });
      i++;
    } else {
      edits.push({ type: 'insert', line: after[j], oldLine: i + 1, newLine: j + 1 });
      j++;
    }
  }
  while (i < m) {
    edits.push({ type: 'delete', line: before[i], oldLine: i + 1, newLine: j + 1 });
    i++;
  }
  while (j < n) {
    edits.push({ type: 'insert', line: after[j], oldLine: i + 1, newLine: j + 1 });
    j++;
  }
  return edits;
}

interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  edits: Edit[];
}

function groupHunks(edits: Edit[], context: number): Hunk[] {
  const changeIndexes = edits.flatMap((edit, index) => edit.type === 'equal' ? [] : [index]);
  if (!changeIndexes.length) return [];

  const ranges: [number, number][] = [];
  for (const index of changeIndexes) {
    const start = Math.max(0, index - context);
    const end = Math.min(edits.length - 1, index + context);
    const previous = ranges.at(-1);
    if (previous && start <= previous[1] + 1) previous[1] = Math.max(previous[1], end);
    else ranges.push([start, end]);
  }

  return ranges.map(([start, end]) => {
    const slice = edits.slice(start, end + 1);
    const oldCount = slice.filter(({ type }) => type !== 'insert').length;
    const newCount = slice.filter(({ type }) => type !== 'delete').length;
    const first = slice[0];
    const oldStart = oldCount === 0 ? Math.max(0, first.oldLine - 1) : first.oldLine;
    const newStart = newCount === 0 ? Math.max(0, first.newLine - 1) : first.newLine;
    return { oldStart, oldCount, newStart, newCount, edits: slice };
  });
}

function formatSingleHunk(path: string, before: string[], after: string[]) {
  return [
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -${before.length ? 1 : 0},${before.length} +${after.length ? 1 : 0},${after.length} @@`,
    ...before.map((line) => '-' + line),
    ...after.map((line) => '+' + line),
  ].join('\n');
}
