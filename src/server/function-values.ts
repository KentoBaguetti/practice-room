import type { FunctionParameter, FunctionSignature, FunctionValueType, Language } from '../domain.ts';

export function matchesType(value: unknown, type: FunctionValueType, language: Language): boolean {
  const integer = (item: unknown) => typeof item === 'number' && Number.isSafeInteger(item)
    && (language !== 'cpp' || (item >= -2147483648 && item <= 2147483647));
  switch (type) {
    case 'int': return integer(value);
    case 'int[]': return Array.isArray(value) && value.every(integer);
    case 'int[][]': return Array.isArray(value) && value.every((row) => Array.isArray(row) && row.every(integer));
    case 'bool': return typeof value === 'boolean';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'string': return typeof value === 'string';
  }
}

function validTree(value: unknown, language: Language): boolean {
  if (value === null) return true;
  if (!Array.isArray(value)) return false;

  // A non-null node adds two child slots. Trailing nulls can be omitted or padded.
  let slots = 1;
  for (const node of value) {
    if (node === null) {
      if (slots > 0) slots--;
    } else {
      if (!slots || !matchesType(node, 'int', language)) return false;
      slots++;
    }
  }
  return true;
}

function validGraph(value: unknown, rooted: boolean, language: Language): boolean {
  if (value === null) return rooted;
  if (typeof value !== 'object' || Array.isArray(value)) return false;
  const { adjacency, values, root } = value as Record<string, unknown>;
  if (!Array.isArray(adjacency) || Object.keys(value).length !== (rooted ? 3 : 1)) return false;
  const index = (item: unknown): item is number =>
    typeof item === 'number' && Number.isSafeInteger(item) && item >= 0 && item < adjacency.length;
  if (!adjacency.every((neighbors) => Array.isArray(neighbors) && neighbors.every(index))) return false;
  if (!rooted) return true;
  return index(root) && Array.isArray(values) && values.length === adjacency.length && matchesType(values, 'int[]', language);
}

function matchesParameter(value: unknown, type: string, language: Language): boolean {
  if (type.endsWith('[]')) {
    return Array.isArray(value) && value.every((entry) => matchesParameter(entry, type.slice(0, -2), language));
  }
  switch (type) {
    case 'int': return matchesType(value, 'int', language);
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'bool': return typeof value === 'boolean';
    case 'string': return typeof value === 'string';
    case 'TreeNode': return validTree(value, language);
    case 'ListNode': return value === null || matchesType(value, 'int[]', language);
    case 'GraphNode': return validGraph(value, true, language);
    case 'Graph': return validGraph(value, false, language);
    case 'json': {
      const pending = [value];
      for (const entry of pending) {
        if (typeof entry === 'number' && !Number.isFinite(entry)) return false;
        if (entry && typeof entry === 'object') {
          for (const child of Object.values(entry)) pending.push(child);
        }
      }
      return true;
    }
    default: return false;
  }
}

export function validParameterValues(values: unknown, parameters: FunctionParameter[], language: Language): values is unknown[] {
  return Array.isArray(values) && values.length === parameters.length
    && parameters.every(({ type }, index) => matchesParameter(values[index], type, language));
}

export function validArguments(input: string, signature: FunctionSignature, language: Language): boolean {
  try {
    return validParameterValues(JSON.parse(input), signature.parameters, language);
  } catch {
    return false;
  }
}
