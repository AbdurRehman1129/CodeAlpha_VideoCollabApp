// Usage: node scripts/test-room.js <jwt-token> <existing-roomId>
// Create a room in the app first (Lobby -> Create new room) and copy its ID.
const { io } = require('socket.io-client');

const [, , token, roomId] = process.argv;
if (!token || !roomId) {
  console.log('Usage: node scripts/test-room.js <jwt-token> <roomId>');
  process.exit(1);
}
const url = process.env.SOCKET_URL || 'http://localhost:5000';

const connect = () =>
  new Promise((resolve, reject) => {
    const s = io(url, { auth: { token }, transports: ['websocket'], reconnection: false });
    s.on('connect', () => resolve(s));
    s.on('connect_error', (e) => reject(new Error(`connect failed: ${e.message}`)));
  });

const once = (socket, event, ms = 3000) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for "${event}"`)), ms);
    socket.once(event, (data) => {
      clearTimeout(t);
      resolve(data);
    });
  });

const join = (socket, id) => new Promise((resolve) => socket.emit('join-room', { roomId: id }, resolve));

let failed = 0;
const check = (name, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} - ${name}`);
  if (!cond) failed++;
};

(async () => {
  const clients = [];
  try {
    const [a, b, c] = await Promise.all([connect(), connect(), connect()]);
    clients.push(a, b, c);

    // A joins an empty room
    let existing = once(a, 'existing-users');
    let res = await join(a, roomId);
    check('A joined the room', res.ok === true);
    check('A sees 0 existing users', (await existing).length === 0);

    // B joins
    let aSees = once(a, 'user-joined');
    existing = once(b, 'existing-users');
    res = await join(b, roomId);
    check('B joined the room', res.ok === true);
    check('B sees 1 existing user (A)', (await existing).length === 1);
    check('A is told that B joined', (await aSees).socketId === b.id);

    // C joins
    aSees = once(a, 'user-joined');
    existing = once(c, 'existing-users');
    await join(c, roomId);
    check('C sees 2 existing users', (await existing).length === 2);
    check('A is told that C joined', (await aSees).socketId === c.id);

    // B disconnects
    const bId = b.id; // socket.id is cleared after disconnect()
    const left = once(a, 'user-left');
    b.disconnect();
    check('A is told that B left', (await left).socketId === bId);

    // Fill the room up to 5 (A, C + 3 more), then try a 6th
    const extra = await Promise.all([connect(), connect(), connect(), connect()]);
    clients.push(...extra);
    for (const s of extra.slice(0, 3)) await join(s, roomId);
    res = await join(extra[3], roomId);
    check('6th user is rejected (room full)', res.ok === false && /full/i.test(res.message));

    // Unknown room
    res = await join(extra[3], 'zzz-zzzz-zzz');
    check('Unknown room is rejected', res.ok === false);
  } catch (err) {
    console.log('ERROR:', err.message);
    failed++;
  }

  clients.forEach((s) => s.disconnect());
  console.log(failed === 0 ? '\nAll checks passed' : `\n${failed} check(s) failed`);
  process.exit(failed === 0 ? 0 : 1);
})();
