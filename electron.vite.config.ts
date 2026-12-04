import { builtinModules } from 'node:module';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

// Everything except Electron and Node builtins is bundled, so the packaged
// app ships no node_modules.
const external = [
  'electron',
  'node:sqlite',
  ...builtinModules,
  ...builtinModules.map((mod) => `node:${mod}`),
];

export default defineConfig({
  main: {
    // Without this electron-vite externalizes every package.json dependency as a bare require().
    build: {
      externalizeDeps: false,
      rollupOptions: { input: { index: 'src/main.ts' }, external },
    },
  },
  preload: {
    build: {
      externalizeDeps: false,
      rollupOptions: {
        input: { preload: 'src/preload.ts', urlbarPreload: 'src/urlbarPreload.ts' },
        output: { entryFileNames: '[name].js' },
        external,
      },
    },
  },
  renderer: {
    root: '.',
    build: { rollupOptions: { input: { index: 'index.html', urlbar: 'urlbar.html' } } },
    plugins: [react()],
  },
});
