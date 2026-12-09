// Tests the waiting room and the host's mic / camera controls.
// Needs two DIFFERENT accounts (host and guest). Start the server normally, then:
//   node scripts/test-admission.js <host-jwt> <guest-jwt>
const { io } = require('socket.io-client');

const [, , hostToken, guestToken] = process.argv;
if (!hostToken || !guestToken) {
  console.log('Usage: node scripts/test-admission.js <host-jwt> <guest-jwt>');
  process.exit(1);
}
const api = process.env.API_URL || 'http://localhost:5000';

const connect = (token) =>
  new Promise((resolve, reject) => {
    const s = io(api, { auth: { token }, transports: ['websocket'], reconnection: false });
    s.on('connect', () => resolve(s));
    s.on('connect_error', (e) => reject(new Error(`connect failed: ${e.message}`)));
  });
const ask = (s, event, payload) =>
  new Promise((resolve) => (payload === undefined ? s.emit(event, resolve) : s.emit(event, payload, resolve)));
const once = (s, event, ms = 3000) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for "${event}"`)), ms);
    s.once(event, (d) => {
      clearTimeout(t);
      resolve(d);
    });
  });

let failed = 0;
const check = (name, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} - ${name}`);
  if (!cond) failed++;
};

(async () => {
  const sockets = [];
  try {
    const res = await fetch(`${api}/api/rooms`, { method: 'POST', headers: { Authorization: `Bearer ${hostToken}` } });
    const roomId = (await res.json()).room.roomId;
    const host = await connect(hostToken);
    sockets.push(host);
    check('host joins without asking', (await ask(host, 'join-room', { roomId })).ok === true);

    let guest = await connect(guestToken);
    sockets.push(guest);
    const request = once(host, 'join-request');
    const first = await ask(guest, 'join-room', { roomId });
    check('guest is put on the waiting list', first.ok === true && first.waiting === true);
    const req = await request;
    check('host sees the request', !!req && req.socketId === guest.id);

    check('a guest cannot admit people', (await ask(guest, 'admit-user', { socketId: guest.id })).ok === false);

    const approved = once(guest, 'join-approved');
    check('host admits the guest', (await ask(host, 'admit-user', { socketId: req.socketId })).ok === true);
    await approved;
    check('guest joins after approval', (await ask(guest, 'join-room', { roomId })).ok === true);

    // Host controls
    const muted = once(guest, 'user-locks');
    check('host mutes the guest', (await ask(host, 'host-control', { to: guest.id, action: 'mute' })).ok === true);
    check('guest is locked', (await muted).micLocked === true);
    check('guest cannot control the host', (await ask(guest, 'host-control', { to: host.id, action: 'mute' })).ok === false);

    // Coming back later does not need a new approval
    guest.disconnect();
    guest = await connect(guestToken);
    sockets.push(guest);
    const again = await ask(guest, 'join-room', { roomId });
    check('an admitted guest can rejoin without asking', again.ok === true && !again.waiting);

    // Removing someone takes away the approval
    const removed = once(guest, 'removed-from-room');
    check('host removes the guest', (await ask(host, 'host-control', { to: guest.id, action: 'remove' })).ok === true);
    await removed;
    const back = await ask(guest, 'join-room', { roomId });
    check('a removed guest has to wait again', back.ok === true && back.waiting === true);

    // Deny path: needs a third account, so we only check the host-only rule here
    await ask(host, 'end-room');
  } catch (err) {
    console.log('ERROR:', err.message);
    failed++;
  } finally {
    sockets.forEach((s) => s.disconnect());
    console.log(failed === 0 ? '\nAll admission checks passed' : `\n${failed} check(s) failed`);
    process.exit(failed === 0 ? 0 : 1);
  }
})();
