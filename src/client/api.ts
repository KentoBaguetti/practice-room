export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch('/api' + path, {
      ...init,
      headers: init?.body ? { 'Content-Type': 'application/json', ...init.headers } : init?.headers,
    });
  } catch {
    throw new Error('Practice room could not connect to its local server.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) throw new Error(data?.message ?? 'The server could not complete this request.');
  return data as T;
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}
