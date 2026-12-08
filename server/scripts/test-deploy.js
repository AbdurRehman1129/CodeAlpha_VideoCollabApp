// Phase 33 test: checks a DEPLOYED site.
// Usage: node scripts/test-deploy.js <backend-url> <frontend-url> [jwt-token room-id]
//   e.g. node scripts/test-deploy.js https://videocollab-api.onrender.com https://my-app.vercel.app
// Without a token the public checks run. With a token (copy it from the browser: DevTools >
// Application > Local Storage > token) and an existing room ID, it also checks the login-only
// parts: TURN list, a real wss:// socket connection and joining the room.
const { io } = require('socket.io-client');

const [, , apiArg, webArg, token, roomId] = process.argv;
if (!apiArg || !webArg) {
  console.log('Usage: node scripts/test-deploy.js <backend-url> <frontend-url> [jwt-token room-id]');
  process.exit(1);
}
const api = apiArg.replace(/\/+$/, '');
const web = webArg.replace(/\/+$/, '');
const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)/.test(api);

let failed = 0;
const check = (name, cond, hint) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} - ${name}`);
  if (!cond) {
    failed++;
    if (hint) console.log(`       -> ${hint}`);
  }
};
const get = async (url, options) => {
  try {
    return await fetch(url, { signal: AbortSignal.timeout(70000), ...options }); // free hosting wakes up slowly
  } catch (err) {
    return { ok: false, status: 0, headers: new Headers(), text: async () => '', json: async () => ({}), error: err.message };
  }
};

(async () => {
  console.log('(the first request can take up to a minute while free hosting wakes up)\n');

  // ---- backend
  check('backend uses https', api.startsWith('https://') || isLocal, 'deployed backends must be https');
  const health = await get(`${api}/api/health`);
  check('GET /api/health answers 200', health.status === 200, health.error || `status ${health.status}: is the backend deployed and running?`);
  const hb = health.status === 200 ? await health.json() : {};
  check('database is connected', hb.database === 'connected', 'check MONGO_URI and Atlas > Network Access (allow 0.0.0.0/0)');
  check('security headers are on (helmet)', health.headers.get('x-content-type-options') === 'nosniff');

  const good = await get(`${api}/api/health`, { headers: { Origin: web } });
  check('CORS allows your frontend', good.headers.get('access-control-allow-origin') === web, `set CLIENT_URL=${web} on the backend (exact address, no trailing slash) and redeploy`);
  const evil = await get(`${api}/api/health`, { headers: { Origin: 'https://evil.example' } });
  check('CORS refuses other websites', !evil.headers.get('access-control-allow-origin'));

  const ice = await get(`${api}/api/ice-servers`);
  check('/api/ice-servers needs a login (401)', ice.status === 401);

  // ---- frontend
  const home = await get(web);
  const html = await home.text();
  check('frontend answers 200 with the app', home.status === 200 && /<div id="root">/.test(html), home.error || `status ${home.status}`);
  const deep = await get(`${web}/room/abc-defg-hij`);
  const deepHtml = await deep.text();
  check('opening /room/... directly works (no 404 on refresh)', deep.status === 200 && /<div id="root">/.test(deepHtml), 'add the rewrite rule: client/vercel.json (Vercel) or client/public/_redirects (Netlify)');
  check('frontend uses https', web.startsWith('https://') || /^https?:\/\/localhost/.test(web), 'the camera only works on https');

  // ---- logged-in checks
  if (token) {
    const me = await get(`${api}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
    check('your token is accepted by the backend', me.status === 200, 'the token is from another environment or expired: log in on the deployed site and copy it again');
    const iceAuth = await get(`${api}/api/ice-servers`, { headers: { Authorization: `Bearer ${token}` } });
    const body = iceAuth.status === 200 ? await iceAuth.json() : {};
    check('TURN servers are offered', body.turn === true, 'set METERED_DOMAIN and METERED_API_KEY on the backend (run npm run check:turn locally first)');

    const connect = (origin) =>
      new Promise((resolve) => {
        const s = io(api, { auth: { token }, transports: ['websocket'], reconnection: false, extraHeaders: { Origin: origin } });
        s.on('connect', () => resolve(s));
        s.on('connect_error', () => resolve(null));
        setTimeout(() => resolve(null), 20000);
      });
    const socket = await connect(web);
    check('real-time socket connects over websocket', !!socket, 'the backend must allow websockets (Render/Railway do) and CLIENT_URL must match');
    if (socket && roomId) {
      const res = await new Promise((r) => socket.emit('join-room', { roomId }, r));
      check('joining the room works', res && res.ok === true, res && res.message);
    }
    if (socket) socket.disconnect();
    if (!isLocal) {
      const bad = await connect('https://evil.example');
      check('a socket from another website is refused (production)', !bad, 'set NODE_ENV=production on the backend');
      if (bad) bad.disconnect();
    }
  } else {
    console.log('\n(login checks skipped: add a token and room ID to test the TURN list and the socket connection)');
  }

  console.log(failed === 0 ? '\nAll checks passed' : `\n${failed} check(s) failed`);
  process.exit(failed === 0 ? 0 : 1);
})();
