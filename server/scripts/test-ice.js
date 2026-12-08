// Phase 32 test:  npm run test:ice   (no running server and no database needed)
// Checks how the STUN/TURN list is built from environment variables, the Metered path (with a
// local fake Metered server) and that GET /api/ice-servers needs a login.
process.env.JWT_SECRET = 'test-secret-'.repeat(4);
const http = require('http');
const jwt = require('jsonwebtoken');
const User = require('../models/User');

let failed = 0;
const check = (name, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} - ${name}`);
  if (!cond) failed++;
};
const clearEnv = () => {
  ['METERED_DOMAIN', 'METERED_API_KEY', 'TURN_URLS', 'TURN_USERNAME', 'TURN_CREDENTIAL', 'STUN_URLS'].forEach(
    (k) => delete process.env[k]
  );
};
const isTurn = (s) => /^turns?:/i.test([].concat(s.urls)[0]);

(async () => {
  const { getIceServers, resetCache } = require('../config/ice');

  // 1. nothing configured
  clearEnv();
  let r = await getIceServers();
  check('no TURN configured: STUN only, turn = false', r.turn === false && r.iceServers.length === 2 && !r.iceServers.some(isTurn));

  // 2. custom STUN
  process.env.STUN_URLS = 'stun:stun.example.com:3478';
  r = await getIceServers();
  check('STUN_URLS replaces the default STUN list', r.iceServers.length === 1 && r.iceServers[0].urls === 'stun:stun.example.com:3478');
  clearEnv();

  // 3. static TURN
  process.env.TURN_URLS = 'turn:t.example.com:80, turn:t.example.com:80?transport=tcp ,turns:t.example.com:443?transport=tcp';
  process.env.TURN_USERNAME = 'user1';
  process.env.TURN_CREDENTIAL = 'pass1';
  r = await getIceServers();
  const turn = r.iceServers.find(isTurn);
  check('static TURN: turn = true', r.turn === true && !!turn);
  check('static TURN: 3 urls, username and credential', turn.urls.length === 3 && turn.username === 'user1' && turn.credential === 'pass1');
  check('static TURN: STUN servers are still included', r.iceServers.filter((s) => !isTurn(s)).length === 2);

  // 4. incomplete / bad settings are ignored instead of breaking calls
  delete process.env.TURN_CREDENTIAL;
  r = await getIceServers();
  check('TURN without a credential is ignored', r.turn === false);
  clearEnv();
  process.env.TURN_URLS = 'http://evil.example,javascript:alert(1)';
  process.env.TURN_USERNAME = 'u';
  process.env.TURN_CREDENTIAL = 'p';
  r = await getIceServers();
  check('urls that are not stun:/turn: are dropped', r.turn === false);
  clearEnv();

  // 5. Metered (local fake server)
  let hits = 0;
  let mode = 'ok';
  let lastUrl = '';
  const fake = http.createServer((req, res) => {
    hits += 1;
    lastUrl = req.url;
    if (mode === 'unauthorized') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      return res.end('{"error":"Invalid API Key"}');
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify([
        { urls: 'stun:m.example.com:80' },
        { urls: 'turn:m.example.com:80', username: 'mu', credential: 'mc' },
        { urls: 'turn:m.example.com:443?transport=tcp', username: 'mu', credential: 'mc' },
        { urls: 'turn:broken.example.com:80' }, // no credentials: must be dropped
      ])
    );
  });
  await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
  process.env.METERED_DOMAIN = `http://127.0.0.1:${fake.address().port}`;
  process.env.METERED_API_KEY = 'key with space&';
  resetCache();
  r = await getIceServers();
  const mt = r.iceServers.filter(isTurn);
  check('Metered: TURN servers from the API are used', r.turn === true && mt.length === 2);
  check('Metered: an entry without credentials is dropped', !mt.some((s) => String(s.urls).includes('broken')));
  check('Metered: the API key is sent URL-encoded', lastUrl.includes('apiKey=key%20with%20space%26'));
  await getIceServers();
  check('Metered: the answer is cached (one request for two calls)', hits === 1);
  mode = 'unauthorized';
  resetCache();
  // The fake server now answers 401 on purpose, and the code logs that. Hide the log line here
  // so it cannot be mistaken for a real problem.
  const realError = console.error;
  let logged = '';
  console.error = (msg) => { logged = String(msg); };
  r = await getIceServers();
  console.error = realError;
  check('Metered: a rejected API key falls back to STUN only, no crash', r.turn === false && r.iceServers.length === 2);
  check('Metered: the rejection is logged without the API key', /401/.test(logged) && !logged.includes('key'));
  fake.close();
  clearEnv();

  // 5b. the exact answer shape the real Metered API returns (placeholder credentials)
  const real = require('../config/ice').clean([
    { urls: 'stun:stun.relay.metered.ca:80' },
    { urls: 'turn:global.relay.metered.ca:80', username: 'u', credential: 'c' },
    { urls: 'turn:global.relay.metered.ca:80?transport=tcp', username: 'u', credential: 'c' },
    { urls: 'turn:global.relay.metered.ca:443', username: 'u', credential: 'c' },
    { urls: 'turns:global.relay.metered.ca:443?transport=tcp', username: 'u', credential: 'c' },
  ]);
  check('Metered real answer shape: 1 STUN + 4 TURN entries (incl. turns: over TLS) are kept', real.length === 5 && real.filter(isTurn).length === 4);

  // 6. the REST route needs a login
  User.findById = async (id) => ({ _id: id, name: 'T', email: 't@x.co' });
  const app = require('../app');
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let res = await fetch(`${base}/api/ice-servers`);
  check('GET /api/ice-servers without a login is refused (401)', res.status === 401);
  process.env.TURN_URLS = 'turn:t.example.com:80';
  process.env.TURN_USERNAME = 'user1';
  process.env.TURN_CREDENTIAL = 'pass1';
  const token = jwt.sign({ id: '1' }, process.env.JWT_SECRET);
  res = await fetch(`${base}/api/ice-servers`, { headers: { Authorization: `Bearer ${token}` } });
  const body = await res.json();
  check('with a login it returns the list', res.status === 200 && body.turn === true && body.iceServers.some(isTurn));
  check('the answer is not cacheable', /no-store/.test(res.headers.get('cache-control') || ''));
  server.close();

  console.log(failed === 0 ? '\nAll checks passed' : `\n${failed} check(s) failed`);
  process.exit(failed === 0 ? 0 : 1);
})();
