import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
mkdirSync(path('../../data/'), { recursive: true });
const { app, interruptPending } = createApp({
  databasePath: path('../../data/practice.sqlite'),
  staticRoot: path('../../dist/'),
});

await app.listen({ host: '127.0.0.1', port: 4174 });
interruptPending();
console.log('Practice room API: http://127.0.0.1:4174');

let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  await app.close();
}
process.on('SIGINT', close);
process.on('SIGTERM', close);
