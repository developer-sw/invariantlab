import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// The live benchmark exposes only the frozen, public synthetic study inputs.
const studyInputs = {
  corpus: '../../benchmarks/intent-corpus.json',
  extraction: './extraction.mjs',
  fullPrompt: './cases.mjs',
  fullModel: './sdk.mjs'
};
const studyModule = 'virtual:invariantlab-intent-study';

export default defineConfig({
  plugins: [{
    name: 'fixed-intent-study',
    resolveId(id) { if (id === studyModule) return '\0' + studyModule; },
    load(id) {
      if (id !== '\0' + studyModule) return;
      const files = Object.fromEntries(Object.entries(studyInputs)
        .map(([key, path]) => [key, readFileSync(new URL(path, import.meta.url), 'utf8')]));
      const hashes = Object.fromEntries(Object.entries(files)
        .map(([key, source]) => [key, createHash('sha256').update(source.replaceAll('\r\n', '\n')).digest('hex')]));
      return 'export const corpus = ' + JSON.stringify(JSON.parse(files.corpus)) +
        '; export const hashes = ' + JSON.stringify(hashes);
    }
  }],
  build: { rollupOptions: { input: { diagnostic:'index.html', study:'intent-study.html' } } },
  server: {
    host: '127.0.0.1', port: 5174, strictPort: true,
    proxy: { '^/api/(specs/validate|intents/compile)$': 'http://127.0.0.1:8080' }
  }
});
