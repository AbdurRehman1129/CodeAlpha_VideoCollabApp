import { API_URL } from '../api/axios.js';

// Shown only on a DEPLOYED site whose build still points at localhost. This is the most common
// deployment mistake: VITE_API_URL was not set in the hosting dashboard before the build, so
// the page tries to reach a backend on the visitor's own computer.
export default function ConfigWarning() {
  const host = window.location.hostname;
  const isLocalPage = host === 'localhost' || host === '127.0.0.1' || /^192\.168\.|^10\./.test(host);
  const pointsAtLocalhost = /localhost|127\.0\.0\.1/.test(API_URL || '');
  if (!import.meta.env.PROD || isLocalPage || !pointsAtLocalhost) return null;

  return (
    <div className="config-warning" role="alert">
      This site is not connected to its server: <code>VITE_API_URL</code> was not set when it was
      built. Set it in your hosting dashboard (for example <code>https://your-api.onrender.com</code>)
      and redeploy.
    </div>
  );
}
