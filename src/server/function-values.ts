import type { FunctionSignature, FunctionValueType, Language } from '../domain.ts';

export function matchesType(value: unknown, type: FunctionValueType, language: Language): boolean {
  const integer = (item: unknown) => typeof item === 'number' && Number.isSafeInteger(item)
    && (language !== 'cpp' || (item >= -2147483648 && item <= 2147483647));
  return type === 'int' ? integer(value) : Array.isArray(value) && value.every(integer);
}

export function validArguments(input: string, signature: FunctionSignature, language: Language): boolean {
  try {
    const values: unknown = JSON.parse(input);
    return Array.isArray(values) && values.length === signature.parameters.length
      && signature.parameters.every(({ type }, index) => matchesType(values[index], type, language));
  } catch {
    return false;
  }
}
