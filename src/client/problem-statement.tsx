// Keep the original line breaks, indentation and numbering in pasted examples.
// Only interpret inline code and fenced blocks, never HTML from an import.
export function ProblemStatement({ text }: { text: string }) {
  const blocks = text.split(/^```[^\n]*\n([\s\S]*?)^```[ \t]*\r?$/gm);
  return <div className="problem-statement">
    {blocks.map((block, index) => index % 2
      ? <pre key={index}><code>{block.replace(/\r?\n$/, '')}</code></pre>
      : block.split(/(?:\r?\n){2,}/).map((paragraph, line) => paragraph.trim() && (
        <p key={line}>{paragraph.replace(/^\r?\n|\r?\n$/g, '').split(/`([^`\n]+)`/).map((part, i) =>
          i % 2 ? <code key={i}>{part}</code> : part)}</p>
      )))}
  </div>;
}
