import { spawn } from 'node:child_process';

const commands = [
  ['--watch', 'src/server/index.ts'],
  ['node_modules/vite/bin/vite.js'],
];
const processes = commands.map((args) => spawn(process.execPath, args, { stdio: 'inherit' }));

function stop(code) {
  for (const child of processes) child.kill();
  process.exitCode = code;
}

for (const child of processes) {
  child.once('error', (error) => {
    console.error(error.message);
    stop(1);
  });
  child.once('exit', (code) => stop(code ?? process.exitCode ?? 0));
}
process.once('SIGINT', () => stop(130));
process.once('SIGTERM', () => stop(143));
