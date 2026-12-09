// Phase 27 test: late joiners receive the whiteboard history.
// Usage: node scripts/test-whiteboard.js <jwt-token> <existing-roomId>
// One login joins the room several times, so server/.env needs ALLOW_DUPLICATE_SESSIONS=true
// and the server must be RESTARTED after you change it. The room must be EMPTY (close every
// browser tab in it) when you start.
// Create a room in the app first (Lobby -> Create new room) and copy its ID.
const { io } = require('socket.io-client');

const [, , token, roomId] = process.argv;
if (!token || !roomId) {
  console.log('Usage: node scripts/test-whiteboard.js <jwt-token> <roomId>');
  process.exit(1);
}
const url = process.env.SOCKET_URL || 'http://localhost:5000';

const connect = () =>
  new Promise((resolve, reject) => {
    const s = io(url, { auth: { token }, transports: ['websocket'], reconnection: false });
    s.history = []; // every whiteboard-history message this socket received
    s.on('whiteboard-history', (m) => s.history.push(m));
    s.on('session-replaced', () => {
      console.log('\nSTOP: the server ended an older session of this account.');
      console.log('Set ALLOW_DUPLICATE_SESSIONS=true in server/.env, restart the server, and try again.');
      process.exit(2);
    });
    s.on('connect', () => resolve(s));
    s.on('connect_error', (e) => reject(new Error(`connect failed: ${e.message}`)));
  });

const join = (socket, id) => new Promise((resolve) => socket.emit('join-room', { roomId: id }, resolve));
const claim = (socket, payload) => new Promise((resolve) => socket.emit('board-claim', payload || {}, resolve));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const strokesOf = (s) => s.history.flatMap((m) => m.strokes);

let failed = 0;
const check = (name, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} - ${name}`);
  if (!cond) failed++;
};

const line = (strokeId, color, n, done) => ({
  strokeId,
  color,
  size: 4,
  points: Array.from({ length: n }, (_, i) => ({ x: i / 100, y: 0.5 })),
  done,
});

(async () => {
  const clients = [];
  try {
    const a = await connect();
    clients.push(a);
    await join(a, roomId);
    await wait(100);
    check('A joins an empty room and gets an empty history (reset)', a.history.length === 1 && a.history[0].reset === true && a.history[0].strokes.length === 0);

    const claimed = await claim(a);
    check('A takes the drawing turn', claimed && claimed.ok === true);

    // A draws two finished strokes and one that is still in progress
    a.emit('draw', line('s1', '#ff0000', 10, true));
    a.emit('draw', line('s2', '#00ff00', 5, true));
    a.emit('draw', line('s3', '#0000ff', 3, false));
    await wait(200);

    // B joins late
    const b = await connect();
    clients.push(b);
    await join(b, roomId);
    await wait(200);
    let got = strokesOf(b);
    check('B (late joiner) receives 3 strokes', got.length === 3);
    check('stroke s1 has 10 points and is done', !!got.find((s) => s.strokeId === 's1' && s.points.length === 10 && s.done));
    check('stroke s3 is still open (done = false)', !!got.find((s) => s.strokeId === 's3' && s.points.length === 3 && !s.done));
    check('strokes carry the author socketId', got.every((s) => s.socketId === a.id));

    // The unfinished stroke continues: B must receive the live piece too
    const live = new Promise((resolve) => b.once('draw', resolve));
    a.emit('draw', line('s3', '#0000ff', 2, true));
    const piece = await Promise.race([live, wait(1000).then(() => null)]);
    check('B receives the rest of stroke s3 live', !!piece && piece.strokeId === 's3');

    // Lock: B is only watching. B cannot take the turn, draw or clear while A holds it.
    const denied = await claim(b);
    check('B cannot take the turn while A is drawing', denied && denied.ok === false);
    let aGotDraw = false;
    a.once('draw', () => (aGotDraw = true));
    b.emit('draw', line('hack', '#000000', 5, true));
    b.emit('draw-clear');
    await wait(200);
    check('B drawing is ignored (A never receives it)', !aGotDraw);
    check('B clear is ignored (history still has strokes)', strokesOf(await (async () => { const t = await connect(); clients.push(t); await join(t, roomId); await wait(150); return t; })()).length >= 3);

    // A long stroke is split into several history messages
    a.emit('draw', line('big', '#123456', 100, false));
    for (let i = 0; i < 60; i++) a.emit('draw', line('big', '#123456', 100, i === 59));
    await wait(400);
    const c = await connect();
    clients.push(c);
    await join(c, roomId);
    await wait(300);
    const big = strokesOf(c).filter((s) => s.strokeId === 'big');
    const bigPoints = big.reduce((n, s) => n + s.points.length, 0);
    check('C gets the 6100-point stroke complete (split over messages)', bigPoints === 6100 && c.history.length > 1);
    check('only the last piece of the big stroke is done', big.filter((s) => s.done).length === 1 && big[big.length - 1].done);

    // Clear wipes the history (only the person drawing may clear)
    a.emit('draw-clear');
    await wait(200);
    const d = await connect();
    clients.push(d);
    await join(d, roomId);
    await wait(200);
    check('after "clear" a new joiner gets an empty board', strokesOf(d).length === 0);

    a.emit('board-release', {}, () => {});
    await wait(100);
    // Everybody leaves: the drawing is gone, even if somebody draws and the room empties
    await claim(a);
    a.emit('draw', line('s9', '#abcdef', 4, true));
    await wait(100);
    clients.forEach((s) => s.disconnect());
    await wait(300);
    const e = await connect();
    clients.push(e);
    await join(e, roomId);
    await wait(200);
    check('empty room: the history was removed', strokesOf(e).length === 0);
  } catch (err) {
    console.log('ERROR:', err.message);
    failed++;
  }

  clients.forEach((s) => s.disconnect());
  console.log(failed === 0 ? '\nAll checks passed' : `\n${failed} check(s) failed`);
  process.exit(failed === 0 ? 0 : 1);
})();
