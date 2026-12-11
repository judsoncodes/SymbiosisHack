import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [react()],
  server: {
    strictPort: true,
    fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:' + (process.env.VYRA_EXPRESS_PORT || '5000'),
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
});
