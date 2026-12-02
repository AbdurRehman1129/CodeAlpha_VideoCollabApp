import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

// npm run dev      -> normal development on http://localhost:5173
// npm run dev:lan  -> HTTPS + reachable from your phone/other PC on the same Wi-Fi.
//                     Browsers only allow the camera on HTTPS (or localhost), so for other
//                     devices we serve HTTPS and proxy /api and /socket.io to the backend.
export default defineConfig(({ mode }) => {
  const lan = mode === 'lan';
  return {
    plugins: lan ? [react(), basicSsl()] : [react()],
    server: {
      port: 5173,
      host: lan,
      proxy: lan
        ? {
            '/api': { target: 'http://localhost:5000', changeOrigin: true },
            '/socket.io': { target: 'http://localhost:5000', ws: true, changeOrigin: true },
          }
        : undefined,
    },
  };
});
