import tailwind from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

import ask from './api/ask';

/** Runs api/ask.ts in development the way the host runs it in production. */
const api: Plugin = {
  name: 'leyden-api',
  configureServer(server) {
    server.middlewares.use('/api/ask', (req, res) => {
      void ask(new Request(`http://localhost${req.originalUrl ?? ''}`, { method: req.method })).then(async (r) => {
        res.writeHead(r.status, Object.fromEntries(r.headers));
        res.end(await r.text());
      });
    });
  },
};

export default defineConfig({
  plugins: [react(), tailwind(), api],
  server: {
    proxy: { '/shop-wallet': { target: 'https://cashu.mutinynet.com', changeOrigin: true, rewrite: (p) => p.replace('/shop-wallet', '/v1/mint/quote/bolt11') } },
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
