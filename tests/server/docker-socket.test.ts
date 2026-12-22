import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { dockerSocketPath } from '../../src/server/docker-socket.ts';

function fixture(t: TestContext) {
  const config = mkdtempSync(join(tmpdir(), 'practice-socket-'));
  t.after(() => rmSync(config, { recursive: true, force: true }));
  const directory = join(config, 'contexts', 'meta', '2d89b732b01a00a2d1675ed3cee9fd0f965daadf90603c989dd3afd4569c6896');
  mkdirSync(directory, { recursive: true });
  return {
    env: { DOCKER_CONFIG: config },
    config: join(config, 'config.json'),
    setEndpoint(Host: string, Name = 'orbstack') {
      writeFileSync(join(directory, 'meta.json'), JSON.stringify({ Name, Endpoints: { docker: { Host } } }));
    },
  };
}

test('socket overrides work even without a Docker CLI configuration', () => {
  const env = { DOCKER_HOST: 'unix:///tmp/docker.sock', DOCKER_CONTEXT: 'missing' };
  assert.equal(dockerSocketPath(env), '/tmp/docker.sock');
  assert.equal(dockerSocketPath({ ...env, PRACTICE_ROOM_DOCKER_SOCKET: '/local/docker.sock' }), '/local/docker.sock');
  assert.throws(() => dockerSocketPath({ ...env, PRACTICE_ROOM_DOCKER_SOCKET: 'relative.sock' }));
  assert.throws(() => dockerSocketPath({ DOCKER_HOST: 'tcp://example.invalid:2376' }));
});

test('socket resolution follows Docker context changes and supports an explicit default', (t) => {
  const { env, config, setEndpoint } = fixture(t);
  assert.equal(dockerSocketPath(env), '/var/run/docker.sock');
  setEndpoint('unix:///home/test/.orbstack/run/docker.sock');
  writeFileSync(config, '{"currentContext":"orbstack"}');
  assert.equal(dockerSocketPath(env), '/home/test/.orbstack/run/docker.sock');
  assert.equal(dockerSocketPath({ ...env, DOCKER_CONTEXT: 'default' }), '/var/run/docker.sock');
  writeFileSync(config, '{}');
  assert.equal(dockerSocketPath(env), '/var/run/docker.sock');
  assert.equal(dockerSocketPath({ ...env, DOCKER_CONTEXT: 'orbstack' }), '/home/test/.orbstack/run/docker.sock');
});

test('invalid configuration, missing contexts and remote endpoints never select the default daemon', (t) => {
  const { env, config, setEndpoint } = fixture(t);
  for (const invalid of ['{', '[]', '{"currentContext":0}']) {
    writeFileSync(config, invalid);
    assert.throws(() => dockerSocketPath(env), /current Docker context/);
  }
  writeFileSync(config, '{"currentContext":"orbstack"}');
  assert.throws(() => dockerSocketPath(env), /selected Docker context/);
  setEndpoint('ssh://example.invalid');
  assert.throws(() => dockerSocketPath(env), /local Unix socket/);
  setEndpoint('unix:///tmp/another.sock', 'another');
  assert.throws(() => dockerSocketPath(env), /metadata/);
});
