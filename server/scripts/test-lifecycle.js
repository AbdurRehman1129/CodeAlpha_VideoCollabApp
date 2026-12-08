// Tests that room IDs stop working when the meeting is over.
//
// Start the server with a SHORT grace time so the test does not take minutes:
//   ROOM_EMPTY_GRACE_SECONDS=3 ROOM_SWEEP_SECONDS=1 npm run dev
// Then:
//   node scripts/test-lifecycle.js <host-jwt> <guest-jwt>
// (two different accounts: log in twice and copy each token from localStorage -> token)
const { io } = require('socket.io-client');

const [, , hostToken, guestToken] = process.argv;
if (!hostToken || !guestToken) {
  console.log('Usage: node scripts/test-lifecycle.js <host-jwt> <guest-jwt>');
  process.exit(1);
}
const api = process.env.API_URL || 'http://localhost:5000';
const GRACE_S = Number(process.env.ROOM_EMPTY_GRACE_SECONDS || 3);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const connect = (token) =>
  new Promise((resolve, reject) => {
    const s = io(api, { auth: { token }, transports: ['websocket'], reconnection: false });
    s.on('connect', () => resolve(s));
    s.on('connect_error', (e) => reject(new Error(`connect failed: ${e.message}`)));
  });
const join = (s, roomId) => new Promise((resolve) => s.emit('join-room', { roomId }, resolve));
const emitAck = (s, event) => new Promise((resolve) => s.emit(event, resolve));
const once = (s, event, ms = 3000) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for "${event}"`)), ms);
    s.once(event, (d) => {
      clearTimeout(t);
      resolve(d);
    });
  });
const createRoom = async () => {
  const res = await fetch(`${api}/api/rooms`, { method: 'POST', headers: { Authorization: `Bearer ${hostToken}` } });
  return (await res.json()).room.roomId;
};
const roomStatus = async (roomId) =>
  (await fetch(`${api}/api/rooms/${roomId}`, { headers: { Authorization: `Bearer ${hostToken}` } })).status;

let failed = 0;
const check = (name, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} - ${name}`);
  if (!cond) failed++;
};

(async () => {
  const sockets = [];
  try {
    // 1) A room is deleted a little after the last person leaves
    const r1 = await createRoom();
    check('new room exists', (await roomStatus(r1)) === 200);

    let host = await connect(hostToken);
    sockets.push(host);
    check('host joined', (await join(host, r1)).ok === true);
    host.disconnect();
    await sleep(500);
    check('room survives right after everyone left (grace time)', (await roomStatus(r1)) === 200);

    // 2) coming back inside the grace time keeps the room (page refresh, short network drop)
    host = await connect(hostToken);
    sockets.push(host);
    check('host can rejoin inside the grace time', (await join(host, r1)).ok === true);
    host.disconnect();

    await sleep((GRACE_S + 3) * 1000);
    check('room is deleted after the grace time', (await roomStatus(r1)) === 404);
    host = await connect(hostToken);
    sockets.push(host);
    const late = await join(host, r1);
    check('joining a deleted room fails with a clear message', late.ok === false && /ended/i.test(late.message));

    // 3) host ends the meeting for everyone
    const r2 = await createRoom();
    const h = await connect(hostToken);
    const g = await connect(guestToken);
    sockets.push(h, g);
    await join(h, r2);
    await join(g, r2);

    const denied = await emitAck(g, 'end-room');
    check('a guest cannot end the meeting', denied.ok === false);
    check('room still exists after the refused attempt', (await roomStatus(r2)) === 200);

    const guestHears = once(g, 'room-ended');
    const ended = await emitAck(h, 'end-room');
    check('host ended the meeting', ended.ok === true);
    check('guest is told the meeting ended', !!(await guestHears));
    check('room is deleted immediately', (await roomStatus(r2)) === 404);
    const again = await join(g, r2);
    check('nobody can rejoin an ended meeting', again.ok === false);
  } catch (err) {
    console.log('ERROR:', err.message);
    failed++;
  } finally {
    sockets.forEach((s) => s.disconnect());
    console.log(failed === 0 ? '\nAll lifecycle checks passed' : `\n${failed} check(s) failed`);
    process.exit(failed === 0 ? 0 : 1);
  }
})();
