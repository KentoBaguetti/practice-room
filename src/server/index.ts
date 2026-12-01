import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp, DEFAULT_APP_PORT } from './app.ts';

const port = Number(process.env.PRACTICE_ROOM_PORT ?? DEFAULT_APP_PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PRACTICE_ROOM_PORT must be an integer between 1 and 65535.');
}
const host = process.env.PRACTICE_ROOM_BIND_HOST ?? '127.0.0.1';
if (host !== '127.0.0.1' && host !== '0.0.0.0') {
  throw new Error('PRACTICE_ROOM_BIND_HOST must be 127.0.0.1 or 0.0.0.0.');
}

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
mkdirSync(path('../../data/'), { recursive: true });
const { app, interruptPending } = createApp({
  port,
  databasePath: path('../../data/practice.sqlite'),
  staticRoot: path('../../dist/'),
});

await app.listen({ host, port });
interruptPending();
console.log('Practice room: http://127.0.0.1:' + port);

let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  await app.close();
}
process.on('SIGINT', close);
process.on('SIGTERM', close);
