export type ChatBlock =
  | { kind: 'code'; code: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'paragraph'; text: string };

function matchListItem(line: string): { ordered: boolean; text: string } | null {
  const bullet = /^\s*[-*]\s+([\s\S]*)$/.exec(line);
  if (bullet) return { ordered: false, text: bullet[1] };
  const numbered = /^\s*\d+\.\s+([\s\S]*)$/.exec(line);
  if (numbered) return { ordered: true, text: numbered[1] };
  return null;
}

export function parseChatBlocks(text: string): ChatBlock[] {
  const lines = text.replace(/\r\n|\r|\u2028|\u2029/g, '\n').split('\n');
  const blocks: ChatBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (line.trimStart().startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ kind: 'code', code: codeLines.join('\n') });
      continue;
    }
    const listStart = matchListItem(line);
    if (listStart) {
      const ordered = listStart.ordered;
      const items: string[] = [listStart.text];
      i++;
      while (i < lines.length) {
        const next = matchListItem(lines[i]);
        if (!next || next.ordered !== ordered) break;
        items.push(next.text);
        i++;
      }
      blocks.push({ kind: 'list', ordered, items });
      continue;
    }
    const paragraph: string[] = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !lines[i].trimStart().startsWith('```')
      && !matchListItem(lines[i])) {
      paragraph.push(lines[i]);
      i++;
    }
    blocks.push({ kind: 'paragraph', text: paragraph.join('\n') });
  }

  return blocks;
}

export function parseFileReference(token: string, projectFiles?: string[]): { path: string; line?: number } | null {
  if (!projectFiles?.length) return null;
  const match = /^([A-Za-z0-9_./-]+)(?::(\d+)(?:-\d+)?)?$/.exec(token.trim());
  if (!match) return null;
  const [, path, lineText] = match;
  if (!projectFiles.includes(path)) return null;
  const line = lineText ? Number(lineText) : undefined;
  return { path, ...(line && Number.isInteger(line) && line > 0 && { line }) };
}
