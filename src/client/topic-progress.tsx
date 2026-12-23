import { useRef } from 'react';
import type { ProblemProgress } from '../domain.ts';
import type { topicProgress } from './library-filters.ts';

const columns: ProblemProgress[] = ['Solved', 'Attempted', 'In progress', 'Unattempted'];

export function TopicProgress({ summary, onSelect }: {
  summary: ReturnType<typeof topicProgress>;
  onSelect: (topic: string, progress: ProblemProgress | '') => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  function countButton(row: typeof summary.library, progress: ProblemProgress | '') {
    const count = progress ? row.counts[progress] : row.total;
    return count ? (
      <button className="plain" aria-label={row.label + ', ' + (progress || 'Total') + ': ' + count}
        onClick={() => {
          dialog.current?.close();
          onSelect(row.topic, progress);
        }}>{count}</button>
    ) : <span className="quiet">0</span>;
  }

  return <>
    <button id="topic-progress" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
      Topic progress
    </button>
    <dialog ref={dialog} className="topic-progress" aria-labelledby="topic-progress-title">
      <div className="topic-progress-heading">
        <h2 id="topic-progress-title">Topic progress</h2>
        <button className="plain" aria-label="Close topic progress" onClick={() => dialog.current?.close()}>×</button>
      </div>
      <p className="quiet">Select a count to see the questions. A question can appear in several topics.</p>
      <div className="topic-table">
        <table aria-labelledby="topic-progress-title">
          <thead><tr>
            <th scope="col">Topic</th><th scope="col">Total</th>
            {columns.map(column => <th scope="col" key={column}>{column}</th>)}
          </tr></thead>
          <tbody>
            {[summary.library, ...summary.topics].map(row => (
              <tr key={row.topic}>
                <th scope="row">{row.label}</th>
                <td>{countButton(row, '')}</td>
                {columns.map(column => <td key={column}>{countButton(row, column)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </dialog>
  </>;
}
