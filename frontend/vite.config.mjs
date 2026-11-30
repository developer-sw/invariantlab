import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const local = fileURLToPath(new URL('.', import.meta.url));
const diagnostic = fileURLToPath(new URL('../experiments/stage05-firebase', import.meta.url));
export default defineConfig({
  envDir: existsSync(new URL('.env.local', import.meta.url)) ? local : diagnostic,
  resolve: { dedupe:['firebase'] },
  build: {
    rollupOptions: {
      input: { workbench:local + 'index.html', participant:local + 'participant.html', judge:local + 'judge.html' }
    }
  },
  server: {
    host: '127.0.0.1', port: 5173, strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:8080' }
  }
});
