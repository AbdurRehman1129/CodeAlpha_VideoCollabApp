// Phase 31 test: security checks against a RUNNING server.
// Usage: node scripts/test-security.js [jwt-token roomId]
//   without arguments: the HTTP checks run
//   with a token and an existing room ID: the socket checks run too
// The rate-limit check makes 11 failed logins for a made-up email address; that only locks
// that made-up address for 15 minutes, never your real login.
const { io } = require('socket.io-client');

const [, , token, roomId] = process.argv;
const base = process.env.API_URL || 'http://localhost:5000';
const url = process.env.SOCKET_URL || base;
const allowedOrigin = process.env.TEST_ALLOWED_ORIGIN || 'http://localhost:5173';

let failed = 0;
const check = (name, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} - ${name}`);
  if (!cond) failed++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (path, body, headers = {}) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

(async () => {
  try {
    // ---- headers
    const health = await fetch(`${base}/api/health`);
    check('helmet: X-Content-Type-Options is nosniff', health.headers.get('x-content-type-options') === 'nosniff');
    check('helmet: Strict-Transport-Security is set', !!health.headers.get('strict-transport-security'));
    check('helmet: X-Frame-Options / frame protection is set', !!health.headers.get('x-frame-options') || !!health.headers.get('content-security-policy'));
    check('X-Powered-By is hidden', !health.headers.get('x-powered-by'));

    // ---- CORS allow-list
    const evil = await fetch(`${base}/api/health`, { headers: { Origin: 'http://evil.example' } });
    check('CORS: an unknown website gets no Access-Control-Allow-Origin', !evil.headers.get('access-control-allow-origin'));
    const good = await fetch(`${base}/api/health`, { headers: { Origin: allowedOrigin } });
    check('CORS: our own website is allowed', good.headers.get('access-control-allow-origin') === allowedOrigin);

    // ---- authentication required
    const noToken = await fetch(`${base}/api/rooms/abc-defg-hij`);
    check('rooms API needs a login (401)', noToken.status === 401);
    const badToken = await fetch(`${base}/api/auth/me`, { headers: { Authorization: 'Bearer not.a.token' } });
    check('a bad token is rejected (401)', badToken.status === 401);

    // ---- input validation
    let r = await post('/api/auth/login', { email: { $gt: '' }, password: { $gt: '' } });
    check('login: an object instead of a string is refused (400), no NoSQL injection', r.status === 400);
    r = await post('/api/auth/register', { name: 'A', email: 'not-an-email', password: 'secret1' });
    check('register: invalid email is refused (400)', r.status === 400);
    r = await post('/api/auth/register', { name: ['x'], email: 'a@b.co', password: 'secret1' });
    check('register: non-string name is refused (400)', r.status === 400);
    r = await post('/api/auth/register', { name: 'A', email: 'a@b.co', password: 'x'.repeat(100) });
    check('register: a 100 character password is refused (400)', r.status === 400);
    r = await post('/api/auth/login', '{"email": ');
    check('broken JSON gives 400, not a stack trace', r.status === 400 && !(await r.text()).includes('at '));
    r = await post('/api/auth/login', { email: 'a@b.co', password: 'x'.repeat(30000) });
    check('a 30 KB request body is refused (413)', r.status === 413);

    // ---- rate limiting
    const fake = `ratelimit-test-${Date.now()}@example.com`;
    const codes = [];
    for (let i = 0; i < 12; i++) {
      codes.push((await post('/api/auth/login', { email: fake, password: 'wrong-password' })).status);
    }
    check('login: wrong passwords are answered with 401 at first', codes[0] === 401);
    check('login: after repeated failures the answer is 429', codes.slice(10).every((c) => c === 429));
    console.log(`   status codes: ${codes.join(' ')}`);
    r = await post('/api/auth/login', { email: `other-${Date.now()}@example.com`, password: 'wrong-password' });
    check('login: another email address is not locked out', r.status === 401);
    r = await post('/api/auth/login', { email: fake, password: 'wrong-password' });
    check('the 429 answer is JSON with a message', r.status === 429 && !!(await r.json()).message);

    // ---- sockets
    const anon = io(url, { reconnection: false, transports: ['websocket'] });
    const anonResult = await new Promise((resolve) => {
      anon.on('connect', () => resolve('connected'));
      anon.on('connect_error', () => resolve('rejected'));
      setTimeout(() => resolve('timeout'), 3000);
    });
    anon.disconnect();
    check('socket without a token is rejected', anonResult === 'rejected');

    if (token && roomId) {
      const open = () =>
        new Promise((resolve, reject) => {
          const s = io(url, { auth: { token }, reconnection: false, transports: ['websocket'] });
          s.on('connect', () => resolve(s));
          s.on('connect_error', (e) => reject(new Error(e.message)));
        });
      const a = await open(); // a member of the room
      const b = await open(); // connected but NOT in the room
      const got = [];
      ['offer', 'ice-candidate', 'draw', 'chat-message'].forEach((ev) => a.on(ev, () => got.push(ev)));
      const joined = await new Promise((res) => a.emit('join-room', { roomId }, res));
      check('member A joined the room', joined.ok === true);

      b.emit('offer', { to: a.id, sdp: { type: 'offer', sdp: 'v=0' } });
      b.emit('ice-candidate', { to: a.id, candidate: { candidate: 'x', sdpMid: '0', sdpMLineIndex: 0 } });
      b.emit('draw', { strokeId: 's', color: '#000000', size: 3, points: [{ x: 0.1, y: 0.1 }], done: true });
      const chatAck = await new Promise((res) => b.emit('chat-message', { text: 'x'.repeat(60) }, res));
      await wait(400);
      check('a socket outside the room cannot relay offers / ICE / drawings to a member', got.length === 0);
      check('a socket outside the room cannot chat', chatAck && chatAck.ok === false);

      let res = await new Promise((r2) => b.emit('join-room', { roomId: { $ne: '' } }, r2));
      check('join-room with a non-string room ID is refused', res && res.ok === false);
      res = await new Promise((r2) => b.emit('join-room', { roomId: 'not a room id' }, r2));
      check('join-room with a badly formed room ID is refused', res && res.ok === false);

      const closed = new Promise((resolve) => {
        b.on('disconnect', () => resolve(true));
        setTimeout(() => resolve(false), 3000);
      });
      b.emit('draw', { strokeId: 's', color: '#000000', size: 3, points: [], done: true, junk: 'x'.repeat(300 * 1024) });
      check('an oversized socket message (300 KB) closes the connection', await closed);

      a.disconnect();
      b.disconnect();
    } else {
      console.log('(socket room checks skipped: pass a token and a room ID to run them)');
    }
  } catch (err) {
    console.log('ERROR:', err.message);
    failed++;
  }
  console.log(failed === 0 ? '\nAll checks passed' : `\n${failed} check(s) failed`);
  process.exit(failed === 0 ? 0 : 1);
})();
