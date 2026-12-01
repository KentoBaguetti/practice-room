import type { ClassSequence, ClassSignature, Example, Language } from '../domain.ts';
import { matchesType, validParameterValues } from './function-values.ts';

export function classSequence(input: string, signature: ClassSignature, language: Language): ClassSequence | undefined {
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    return;
  }
  if (!value || typeof value !== 'object' || !('constructorArgs' in value) || !('calls' in value)) return;

  const { constructorArgs, calls } = value;
  if (!validParameterValues(constructorArgs, signature.constructorParameters, language) || !Array.isArray(calls)) return;
  const methods = new Map(signature.methods.map((method) => [method.name, method]));
  const validated: ClassSequence['calls'] = [];
  for (const call of calls) {
    if (!call || typeof call !== 'object' || typeof call.method !== 'string') return;
    const method = methods.get(call.method);
    if (!method || !validParameterValues(call.args, method.parameters, language)) return;
    validated.push({ method: method.name, args: call.args });
  }
  return { constructorArgs, calls: validated };
}

export function invalidClassReturn(calls: ClassSequence['calls'], outputs: unknown[], signature: ClassSignature, language: Language) {
  const types = new Map(signature.methods.map(({ name, returnType }) => [name, returnType]));
  return calls.findIndex(({ method }, index) => {
    const type = types.get(method);
    if (type === 'void') return outputs[index] !== null;
    return !type || !matchesType(outputs[index], type, language);
  });
}

export function fitsCppClassCase(example: Example, signature: ClassSignature): boolean {
  const sequence = classSequence(example.input, signature, 'cpp');
  if (!sequence) return false;
  try {
    const expected: unknown = JSON.parse(example.output);
    return Array.isArray(expected) && expected.length === sequence.calls.length
      && invalidClassReturn(sequence.calls, expected, signature, 'cpp') === -1;
  } catch {
    return false;
  }
}
