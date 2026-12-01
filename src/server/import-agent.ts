import { CodexBridgeError, connectCodex } from './codex-connection.ts';
import type { ImportModel } from '../import-domain.ts';
import { InvalidImport } from './import-draft.ts';

export interface ImportAgent {
  provider: string;
  models?(): Promise<ImportModel[]>;
  complete(instructions: string, input: unknown, model?: string): Promise<unknown>;
}

export { CodexBridgeError as ImportAgentError };

interface BridgeReply {
  models?: ImportModel[];
  result?: unknown;
  invalidJson?: boolean;
  error?: string;
}

export function createImportAgent(env: NodeJS.ProcessEnv = process.env): ImportAgent | null {
  const request = connectCodex(env);
  if (!request) return null;

  const complete = async (message: object, timeout: number) => {
    const response = await request<BridgeReply>(message, timeout);
    if (response.error) throw new CodexBridgeError(response.error);
    return response;
  };

  return {
    provider: 'Codex CLI',
    async models() {
      return (await complete({ action: 'status' }, 2_000)).models ?? [];
    },
    async complete(instructions, input, model) {
      const response = await complete({ action: 'complete', instructions, input, model }, 125_000);
      if (response.invalidJson) throw new InvalidImport('Codex CLI returned invalid JSON.');
      return response.result;
    },
  };
}
