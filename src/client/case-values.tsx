import { memo } from 'react';
import type { Example, RunResult } from '../domain.ts';
import { changedText } from './test-output.ts';

function Value({ text, compare }: { text: string; compare?: string }) {
  if (compare === undefined || text === compare) return <pre>{text || 'No output'}</pre>;
  const { before, changed, after } = changedText(text, compare);
  return <pre>{changed
    ? <>{before}<mark>{changed}</mark>{after}</>
    : <mark>{text || 'No output'}</mark>}</pre>;
}

export const CaseValues = memo(function CaseValues({ example, result, structured, passed }: {
  example?: Example; result?: RunResult; structured: boolean; passed?: boolean;
}) {
  const completed = result?.status === 'completed';
  const actual = completed ? (structured ? JSON.stringify(result.returnValue) : result.stdout) : undefined;
  const mismatch = completed && passed === false && Boolean(example);
  // Match JSON spacing for comparison without changing the input or rejudging it.
  const expected = example && structured && completed ? JSON.stringify(JSON.parse(example.output)) : example?.output;
  const label = structured ? 'return value' : 'output';
  return <div className="io-grid" data-mismatch={mismatch}>
    {example && <>
      <div><h3>{structured ? 'Arguments' : 'Input'}</h3><pre>{example.input}</pre></div>
      <div className="expected-value"><h3>Expected {label}</h3>
        <Value text={expected ?? ''} compare={mismatch ? actual : undefined} />
      </div>
    </>}
    {actual !== undefined && <div className="actual-value">
      <h3>Your {label}</h3>
      <Value text={actual} compare={mismatch ? expected : undefined} />
    </div>}
  </div>;
});
