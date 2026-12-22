import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    fs: {
      // Keep Vite's default exclusions alongside the private grading sources.
      deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**',
        '**/src/server/project-checks/**'],
    },
    proxy: { '/api': 'http://127.0.0.1:' + (process.env.PRACTICE_ROOM_PORT ?? 4174) },
  },
});
