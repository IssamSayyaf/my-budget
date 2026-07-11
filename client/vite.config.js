import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The proxy is why the client never hardcodes an API URL:
// fetch('/api/...') in dev is forwarded to the local Express server.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:4000',
    },
  },
});
