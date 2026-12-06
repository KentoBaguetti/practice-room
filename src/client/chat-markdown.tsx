import { Fragment } from 'react';
import type { ReactNode } from 'react';
import { parseChatBlocks, parseFileReference } from './chat-format.ts';

interface ChatMessageTextProps {
  text: string;
  projectFiles?: string[];
  onOpenFile?: (path: string, line?: number) => void;
}

function renderInline(
  text: string,
  projectFiles?: string[],
  onOpenFile?: (path: string, line?: number) => void,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index));
    const token = match[0];
    if (token.startsWith('`')) {
      const inner = token.slice(1, -1);
      const ref = onOpenFile ? parseFileReference(inner, projectFiles) : null;
      if (ref && onOpenFile) {
        nodes.push(
          <button key={key++} type="button" className="plain chat-file-link"
            title={`Open ${ref.path}${ref.line ? ` at line ${ref.line}` : ''}`}
            onClick={() => onOpenFile(ref.path, ref.line)}>
            <code>{inner}</code>
          </button>,
        );
      } else {
        nodes.push(<code key={key++}>{inner}</code>);
      }
    } else {
      nodes.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

export function ChatMessageText({ text, projectFiles, onOpenFile }: ChatMessageTextProps) {
  const blocks = parseChatBlocks(text);
  if (blocks.length === 0) return <p>{text}</p>;

  return <div className="chat-markdown">
    {blocks.map((block, index) => {
      if (block.kind === 'code') {
        return <pre key={index} className="chat-code"><code>{block.code}</code></pre>;
      }
      if (block.kind === 'list') {
        const Tag = block.ordered ? 'ol' : 'ul';
        return <Tag key={index}>
          {block.items.map((item, itemIndex) => (
            <li key={itemIndex}>{renderInline(item, projectFiles, onOpenFile)}</li>
          ))}
        </Tag>;
      }
      const lines = block.text.split('\n');
      return <p key={index}>
        {lines.map((line, lineIndex) => (
          <Fragment key={lineIndex}>
            {lineIndex > 0 && <br />}
            {renderInline(line, projectFiles, onOpenFile)}
          </Fragment>
        ))}
      </p>;
    })}
  </div>;
}
