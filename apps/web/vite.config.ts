import tailwind from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

import ask from './api/ask.ts';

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
    proxy: { '/shop-wallet': { target: 'https://cashu.mutinynet.com', changeOrigin: true, rewrite: (p) => p.replace('/shop-wallet', '/v1/mint/quote/bolt11') }, '/payer-wallet': { target: 'https://cashu.mutinynet.com', changeOrigin: true, rewrite: (p) => p.replace('/payer-wallet', '/v1/melt/quote/bolt11') } },
  },
  build: {
    target: 'es2022',
    // The physics engine is one 4 MB file (1.7 MB on the wire), loaded after the page for the falling coins.
    chunkSizeWarningLimit: 4400,
    // Its own file, so that the landing page never loads it. Everything that needs Stellar's library belongs in here:
    // a part of it in another file makes a circle, and then the app stops before it starts.
    rolldownOptions: { output: { codeSplitting: { includeDependenciesRecursively: false, groups: [{ name: 'stellar', test: /[\\/]\.pnpm[\\/](@stellar\+|@noble\+ed25519)|[\\/]pay[\\/]dist[\\/](caller|jar|ledger|allowance|quantum|tab)\.js/ }] } } },
  },
});
