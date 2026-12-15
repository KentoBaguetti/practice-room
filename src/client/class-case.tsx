import type { ClassSequence, ClassSignature, Example, Language, RunResult } from '../domain.ts';

function invocation(name: string, args: unknown[]) {
  return name + '(' + args.map((value) => JSON.stringify(value)).join(', ') + ')';
}

function formatResult(value: unknown, language: Language) {
  if (value === null) return language === 'python' ? 'None' : 'No return';
  return JSON.stringify(value);
}

export function ClassCase({ signature, language, example, input, result }: {
  signature: ClassSignature;
  language: Language;
  example?: Example;
  input: string;
  result?: RunResult;
}) {
  const sequence = JSON.parse(example?.input ?? input) as ClassSequence;
  const expected = example ? JSON.parse(example.output) as unknown[] : undefined;
  const actual = Array.isArray(result?.returnValue) ? result.returnValue : [];
  const mismatch = expected?.findIndex((value, index) => index < actual.length &&
    JSON.stringify(value) !== JSON.stringify(actual[index])) ?? -1;
  const failedStep = result?.failedStep ?? (mismatch >= 0 ? mismatch + 1 : undefined);
  const showActual = Boolean(result);
  return (
    <div className="class-case">
      <table aria-label="Class test sequence">
        <thead><tr>
          <th scope="col">Call</th>
          {expected && <th scope="col">Expected</th>}
          {showActual && <th scope="col">Returned</th>}
        </tr></thead>
        <tbody>
          <tr>
            <th scope="row"><code>{invocation(signature.name, sequence.constructorArgs)}</code></th>
            {expected && <td className="quiet">New instance</td>}
            {showActual && <td className={failedStep === 0 ? 'bad' : 'quiet'}>
              {failedStep === 0 ? 'Error' : result?.status === 'completed' || result?.failedStep ? 'Created' : '—'}
            </td>}
          </tr>
          {sequence.calls.map(({ method, args }, index) => (
            <tr key={index} data-failed={failedStep === index + 1}>
              <th scope="row"><code>{index + 1}. {invocation(method, args)}</code></th>
              {expected && <td><code>{formatResult(expected[index], language)}</code></td>}
              {showActual && <td className={failedStep === index + 1 ? 'bad' : undefined}>
                {index < actual.length ? <code>{formatResult(actual[index], language)}</code> : failedStep === index + 1 ? 'Error' : '—'}
                {index < actual.length && failedStep === index + 1 &&
                  <span className="class-case-outcome">{result?.failedStep ? 'Invalid return' : 'Mismatch'}</span>}
              </td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
