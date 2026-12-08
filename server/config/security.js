// Security settings shared by the REST API and Socket.io (Phase 31).

const isProduction = () => process.env.NODE_ENV === 'production';

// Websites allowed to call this server from a browser. CLIENT_URL can hold several,
// separated by commas:  CLIENT_URL=https://myapp.vercel.app,http://localhost:5173
const allowedOrigins = () =>
  (process.env.CLIENT_URL || 'http://localhost:5173')
    .split(',')
    .map((url) => url.trim().replace(/\/+$/, ''))
    .filter(Boolean);

// CORS answer for the cors package and Socket.io. A website that is not in the list simply
// gets no CORS headers, so the browser refuses to hand it the response. (Same-origin calls,
// such as the Vite dev proxy used by `npm run dev:lan`, are not affected.)
const corsOrigin = (origin, callback) => {
  callback(null, !origin || allowedOrigins().includes(origin));
};

// Secrets must come from the environment (.env locally, the host's settings when deployed)
function checkEnvironment() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    console.error('JWT_SECRET is missing. Add it to server/.env');
    process.exit(1);
  }
  const weak = secret.length < 32 || /change_this|secret123|password/i.test(secret);
  if (weak) {
    const text =
      'JWT_SECRET is weak (use at least 32 random characters). Generate one with:\n' +
      "  node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\"";
    if (isProduction()) {
      console.error(text);
      process.exit(1);
    }
    console.warn(`WARNING: ${text}`);
  }
  if (isProduction() && !process.env.CLIENT_URL) {
    console.warn('WARNING: CLIENT_URL is not set; only http://localhost:5173 can use this API');
  }
}

module.exports = { isProduction, allowedOrigins, corsOrigin, checkEnvironment };
