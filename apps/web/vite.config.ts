import tailwind from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwind()],
  server: {
    proxy: { '/shop-wallet': { target: 'https://cashu.mutinynet.com', changeOrigin: true, rewrite: (p) => p.replace('/shop-wallet', '/v1/mint/quote/bolt11') } },
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
