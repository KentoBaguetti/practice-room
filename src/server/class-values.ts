import type { ClassSequence, ClassSignature, Language } from '../domain.ts';
import { validParameterValues } from './function-values.ts';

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
