import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

function unixPath(host: unknown) {
  if (typeof host !== 'string' || !host.startsWith('unix:///') || host.includes('\0')) {
    throw new Error('Select a Docker context with a local Unix socket.');
  }
  return host.slice('unix://'.length);
}

function currentContext(config: string): string {
  try {
    const settings = JSON.parse(readFileSync(join(config, 'config.json'), 'utf8'));
    if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
      if (settings.currentContext === undefined || settings.currentContext === '') return 'default';
      if (typeof settings.currentContext === 'string') return settings.currentContext;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'default';
  }
  throw new Error('Could not read the current Docker context.');
}

export function dockerSocketPath(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.PRACTICE_ROOM_DOCKER_SOCKET;
  if (override) return isAbsolute(override) ? unixPath('unix://' + override) : unixPath(override);
  if (env.DOCKER_HOST) return unixPath(env.DOCKER_HOST);

  const config = env.DOCKER_CONFIG || join(homedir(), '.docker');
  const context = env.DOCKER_CONTEXT || currentContext(config);
  if (context === 'default') return '/var/run/docker.sock';

  // Docker stores metadata by the digest of the context name. Never silently
  // switch daemons when the selected context is missing or unsupported.
  const id = createHash('sha256').update(context).digest('hex');
  let metadata;
  try {
    metadata = JSON.parse(readFileSync(join(config, 'contexts', 'meta', id, 'meta.json'), 'utf8'));
  } catch {
    throw new Error('Could not read the selected Docker context.');
  }
  if (metadata?.Name !== context) throw new Error('Unexpected Docker context metadata.');
  return unixPath(metadata.Endpoints?.docker?.Host);
}
