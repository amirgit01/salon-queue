// Server-less sample for static hosts such as Vercel: the queue logic runs in the browser.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const file = (path) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [react()],
  publicDir: file('demo/public'),
  build: { outDir: 'dist-demo' },
  resolve: {
    alias: [
      { find: /^\.\/api\.js$/, replacement: file('demo/api.js') },
      { find: /^\.\/passwords\.js$/, replacement: file('demo/passwords.js') },
      { find: /^node:(crypto|fs|path|sqlite)$/, replacement: file('demo/node.js') },
    ],
  },
});
