// Phase 29 test: chat is relayed as ciphertext and plain text is refused.
// Usage: node scripts/test-chat.js <jwt-token> <existing-roomId>
// Needs ALLOW_DUPLICATE_SESSIONS=true in server/.env and a server restart (one login joins
// twice). It uses the real client crypto helpers (../client/src/lib/crypto.js).
const { io } = require('socket.io-client');
const path = require('path');
const { pathToFileURL } = require('url');

const [, , token, roomId] = process.argv;
if (!token || !roomId) {
  console.log('Usage: node scripts/test-chat.js <jwt-token> <roomId>');
  process.exit(1);
}
const url = process.env.SOCKET_URL || 'http://localhost:5000';

const connect = () =>
  new Promise((resolve, reject) => {
    const s = io(url, { auth: { token }, transports: ['websocket'], reconnection: false });
    s.on('session-replaced', () => {
      console.log('\nSTOP: set ALLOW_DUPLICATE_SESSIONS=true in server/.env, restart the server, retry.');
      process.exit(2);
    });
    s.on('connect', () => resolve(s));
    s.on('connect_error', (e) => reject(new Error(`connect failed: ${e.message}`)));
  });
const join = (s) => new Promise((resolve) => s.emit('join-room', { roomId }, resolve));
const send = (s, text) => new Promise((resolve) => s.emit('chat-message', { text }, resolve));
const once = (s, event, ms = 2000) =>
  new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), ms);
    s.once(event, (d) => { clearTimeout(t); resolve(d); });
  });

let failed = 0;
const check = (name, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} - ${name}`);
  if (!cond) failed++;
};

(async () => {
  const clients = [];
  try {
    const crypto = await import(pathToFileURL(path.join(__dirname, '../../client/src/lib/crypto.js')).href);
    const key = await crypto.generateRoomKey();
    const wrongKey = await crypto.generateRoomKey();

    const a = await connect();
    const b = await connect();
    clients.push(a, b);
    await join(a);
    await join(b);

    let res = await send(a, 'hello, this is plain text and must be refused');
    check('plain text is refused by the server', res.ok === false && /encrypted/i.test(res.message));
    res = await send(a, 'short');
    check('short text is refused', res.ok === false);

    const secret = 'Meet at 5pm 🔒 – top secret';
    const cipher = await crypto.encryptText(key, secret);
    const arrives = once(b, 'chat-message');
    res = await send(a, cipher);
    check('encrypted message is accepted', res.ok === true);
    const msg = await arrives;
    check('B receives exactly the ciphertext (server did not change it)', !!msg && msg.text === cipher);
    check('ciphertext does not contain the secret', !!msg && !msg.text.includes('Meet') && !msg.text.includes('5pm'));
    check('B decrypts it with the room key', !!msg && (await crypto.decryptText(key, msg.text)) === secret);
    let wrong = false;
    try { await crypto.decryptText(wrongKey, msg.text); } catch { wrong = true; }
    check('a wrong key cannot read it', wrong);

    const long = await crypto.encryptText(key, 'é'.repeat(1000));
    res = await send(a, long);
    check('a maximum-length (1000 character) message fits', res.ok === true);
  } catch (err) {
    console.log('ERROR:', err.message);
    failed++;
  }
  clients.forEach((s) => s.disconnect());
  console.log(failed === 0 ? '\nAll checks passed' : `\n${failed} check(s) failed`);
  process.exit(failed === 0 ? 0 : 1);
})();
