import type { ImportModel } from '../import-domain.ts';

export interface ImportAgent {
  provider: string;
  models?(): Promise<ImportModel[]>;
  complete(instructions: string, input: unknown, model?: string): Promise<unknown>;
}
