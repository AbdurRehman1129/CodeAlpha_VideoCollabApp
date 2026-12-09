import os from 'node:os';
import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

// npm run dev      -> normal development on http://localhost:5173
// npm run dev:lan  -> HTTPS + reachable from your phone/other PC on the same Wi-Fi.
//                     Browsers only allow the camera on HTTPS (or localhost), so for other
//                     devices we serve HTTPS and proxy /api and /socket.io to the backend.
//
// SECURITY: the self-signed dev certificate (it contains a private key) is stored in your
// home folder, OUTSIDE the project, so it can never be committed to Git by accident.
// It is regenerated automatically about every 30 days.
const DEV_CERT_DIR = path.join(os.homedir(), '.videocollab-dev-ssl');

export default defineConfig(({ mode }) => {
  const lan = mode === 'lan';
  // VITE_BASE_PATH=/videocollab/ builds the site for https://yourdomain/videocollab/
  // (leave it empty to host at the root of a domain or subdomain)
  const base = loadEnv(mode, process.cwd(), 'VITE_').VITE_BASE_PATH || '/';
  return {
    base: base.endsWith('/') ? base : `${base}/`,
    plugins: lan ? [react(), basicSsl({ certDir: DEV_CERT_DIR })] : [react()],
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
