import { CODEX_MODEL_ID } from '../import-domain.ts';
import type { ImportAgent } from './import-agent.ts';
import { InvalidImport } from './validation.ts';

export function importModel(value: unknown) {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !CODEX_MODEL_ID.test(value)) {
    throw new InvalidImport('Enter a valid Codex model ID or leave the model blank to use the default.');
  }
  return value;
}

export async function ask<T>(agent: ImportAgent, instructions: string, input: unknown, model: string | undefined, validate: (value: unknown) => T): Promise<T> {
  try {
    return validate(await agent.complete(instructions, input, model));
  } catch (error) {
    if (!(error instanceof InvalidImport)) throw error;
    return validate(await agent.complete(instructions + '\n\nValidation feedback: ' + error.message + '\nReturn only valid JSON matching the requested shape.', input, model));
  }
}
