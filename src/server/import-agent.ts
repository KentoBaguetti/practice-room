import { InvalidImport } from './import-draft.ts';

export interface ImportAgent {
  provider: string;
  complete(instructions: string, input: unknown): Promise<unknown>;
}

const MAX_RESPONSE_BYTES = 256 * 1024;

async function readResponse(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('No model response body.');
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new Error('The model response was too large.');
    }
    text += decoder.decode(value, { stream: true });
  }
}

export function createImportAgent(env: NodeJS.ProcessEnv = process.env): ImportAgent | null {
  const model = env.PRACTICE_ROOM_MODEL?.trim();
  if (!model) return null;

  const base = env.PRACTICE_ROOM_MODEL_BASE_URL?.trim()
    || (env.OPENAI_API_KEY?.trim() ? 'https://api.openai.com/v1' : '');
  if (!base) return null;
  let endpoint: URL;
  try { endpoint = new URL(base.replace(/\/+$/, '') + '/chat/completions'); } catch { return null; }
  if (!['https:', 'http:'].includes(endpoint.protocol) || endpoint.username || endpoint.password
      || endpoint.search || endpoint.hash) return null;
  const key = env.PRACTICE_ROOM_MODEL_API_KEY?.trim()
    || (endpoint.origin === 'https://api.openai.com' ? env.OPENAI_API_KEY?.trim() : undefined);

  return {
    provider: endpoint.host,
    async complete(instructions, input) {
      const response = await fetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          ...(key ? { Authorization: 'Bearer ' + key } : {}),
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: instructions }, { role: 'user', content: JSON.stringify(input) }],
          response_format: { type: 'json_object' },
        }),
        signal: AbortSignal.timeout(90_000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error('The model returned HTTP ' + response.status + '.');
      }
      const data = JSON.parse(await readResponse(response)) as { choices?: { message?: { content?: unknown } }[] };
      const content = data?.choices?.[0]?.message?.content;
      if (typeof content === 'string') {
        try { return JSON.parse(content) as unknown; } catch { /* Ask again with a formatting reminder. */ }
      }
      throw new InvalidImport('The model returned invalid JSON.');
    },
  };
}
