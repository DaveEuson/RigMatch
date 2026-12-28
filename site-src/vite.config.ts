// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/**
 * Builds the script behind site/what-can-my-pc-run.html into one file,
 * dist/fit.js, beside the hand-written pages the deploy copies there
 * (.github/workflows/demo-pages.yml).
 */
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  publicDir: false,
  build: {
    outDir: '../dist',
    emptyOutDir: false,
    modulePreload: false,
    rolldownOptions: {
      input: fileURLToPath(new URL('./fit.ts', import.meta.url)),
      output: { entryFileNames: 'fit.js' },
      // rigmatch-fit's module also reads OLLAMA_HOST, with Node's help. The
      // page never calls that, so the import is dropped with it.
      external: [/^node:/],
      treeshake: { moduleSideEffects: (id: string) => id.replace(/\\/g, '/').endsWith('/site-src/fit.ts') },
    },
  },
});
