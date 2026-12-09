const state = require('../roomState');
const whiteboard = require('../whiteboardState');
const { createLimiter } = require('../limiter');

// Whiteboard drawing (Phase 25).
//   client -> server: draw { strokeId, color, size, points: [{x, y}, ...], done }
//   server -> everybody ELSE in the room: draw { socketId, strokeId, color, size, points, done }
//
// A stroke is sent in pieces while it is being drawn: every message carries the NEW points
// since the previous one, and the last message has done = true. Points are normalised
// (0..1 across the board), so every screen size draws the same picture.
//
// Phase 27: the server also keeps the strokes of each room (whiteboardState.js) and sends
// them to people who join later (see handlers/room.js), so nobody sees an empty board.
//
// The server checks and cleans everything before passing it on: other clients draw whatever
// arrives, so a bad client must not be able to send nonsense.

const MAX_POINTS_PER_MESSAGE = 100;
const MAX_ID_LENGTH = 64;
const MIN_SIZE = 1;
const MAX_SIZE = 100;
const RATE_LIMIT_COUNT = 150; // at most 150 draw messages ...
const RATE_LIMIT_WINDOW_MS = 1000; // ... per second per connection (clients send ~60/s)

const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const clamp01 = (n) => Math.min(1, Math.max(0, n));

// Phase 26: the "Clear" button wipes the board for everybody.
//   client -> server: draw-clear
//   server -> everybody ELSE in the room: draw-clear { socketId, name }
const CLEAR_LIMIT_COUNT = 5; // at most 5 clears ...
const CLEAR_LIMIT_WINDOW_MS = 5000; // ... per 5 seconds per connection

// Drawing turn (only one person draws at a time; the server enforces it).
//   client -> server: board-claim   { force? }  (ack) take the turn; the host may use force to take it over
//   client -> server: board-release { force? }  (ack) give it back; the host may use force to stop somebody
//   client (host) -> server: board-setting { participantsCanDraw }  (ack)
//   server -> room: board-state { ownerSocketId, ownerName, participantsCanDraw, message? }
//   'draw' and 'draw-clear' from anybody who does not hold the turn are ignored.
const CONTROL_LIMIT_COUNT = 20; // at most 20 turn requests ...
const CONTROL_LIMIT_WINDOW_MS = 10000; // ... per 10 seconds per connection
const SWEEP_MS = 5000;
let sweeper = null;

const broadcast = (io, roomId, extra = {}) =>
  io.to(roomId).emit('board-state', { ...whiteboard.getControl(roomId), ...extra });

module.exports = (io, socket) => {
  whiteboard.setNotifier((roomId, extra) => broadcast(io, roomId, extra));
  if (!sweeper) {
    // Releases turns that were not used (somebody walked away while holding the board)
    sweeper = setInterval(() => {
      whiteboard.expireIdle().forEach(({ roomId, name }) => {
        broadcast(io, roomId, { message: `${name}'s drawing turn ended (no activity)` });
      });
    }, SWEEP_MS);
    if (sweeper.unref) sweeper.unref();
  }

  const allowControl = createLimiter(CONTROL_LIMIT_COUNT, CONTROL_LIMIT_WINDOW_MS);
  const who = () => {
    const roomId = socket.data.roomId;
    const me = roomId && state.getUser(roomId, socket.id);
    return me ? { roomId, me } : null;
  };

  socket.on('board-claim', (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const ctx = who();
    if (!ctx) return reply({ ok: false, message: 'You are not in a room' });
    if (!allowControl()) return reply({ ok: false, message: 'Too many requests, wait a moment' });
    const force = !!payload && payload.force === true;
    const result = whiteboard.claim(
      ctx.roomId,
      { socketId: socket.id, name: socket.user.name, isHost: !!ctx.me.isHost },
      { force }
    );
    if (!result.ok) return reply(result);
    broadcast(io, ctx.roomId, {
      message: result.previous ? `${socket.user.name} took over the board` : '',
    });
    reply({ ok: true });
  });

  socket.on('board-release', (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const ctx = who();
    if (!ctx) return reply({ ok: false, message: 'You are not in a room' });
    if (!allowControl()) return reply({ ok: false, message: 'Too many requests, wait a moment' });
    const force = !!payload && payload.force === true && !!ctx.me.isHost;
    const was = whiteboard.release(ctx.roomId, socket.id, { force });
    if (was) {
      broadcast(io, ctx.roomId, {
        message: was.socketId === socket.id ? '' : `${socket.user.name} stopped ${was.name}'s drawing`,
      });
    }
    reply({ ok: true });
  });

  socket.on('board-setting', (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const ctx = who();
    if (!ctx || !ctx.me.isHost) return reply({ ok: false, message: 'Only the host can do this' });
    if (!allowControl()) return reply({ ok: false, message: 'Too many requests, wait a moment' });
    if (!payload || typeof payload.participantsCanDraw !== 'boolean') {
      return reply({ ok: false, message: 'Invalid request' });
    }
    const lost = whiteboard.setParticipantsCanDraw(ctx.roomId, payload.participantsCanDraw);
    broadcast(io, ctx.roomId, {
      message: payload.participantsCanDraw
        ? 'The host allowed everybody to draw'
        : `The host turned drawing off for participants${lost ? ` (${lost.name}'s turn ended)` : ''}`,
    });
    reply({ ok: true });
  });

  let lastResync = 0;
  // A draw / clear from somebody without the turn: ignore it and (at most every 2 seconds)
  // send them the real state so their screen locks too
  const denied = () => {
    const now = Date.now();
    if (now - lastResync < 2000) return;
    lastResync = now;
    socket.emit('board-state', whiteboard.getControl(socket.data.roomId));
  };

  let windowStart = Date.now();
  let count = 0;
  let clearWindowStart = Date.now();
  let clearCount = 0;

  // Undo: take back one of MY finished strokes (only while I hold the turn).
  //   client -> server: draw-undo { strokeId }
  //   server -> everybody ELSE: draw-undo { socketId, strokeId }
  // "Redo" needs no message of its own: the client simply sends the stroke again.
  const allowUndo = createLimiter(30, 5000);
  socket.on('draw-undo', (payload) => {
    const roomId = socket.data.roomId;
    if (!roomId || !state.isInRoom(roomId, socket.id)) return;
    if (!whiteboard.isOwner(roomId, socket.id)) return denied();
    if (!allowUndo()) return;
    const strokeId = payload && payload.strokeId;
    if (typeof strokeId !== 'string' || !strokeId || strokeId.length > MAX_ID_LENGTH) return;
    whiteboard.touch(roomId, socket.id);
    if (whiteboard.removeStroke(roomId, socket.id, strokeId)) {
      socket.to(roomId).emit('draw-undo', { socketId: socket.id, strokeId });
    }
  });

  socket.on('draw-clear', () => {
    const roomId = socket.data.roomId;
    if (!roomId || !state.isInRoom(roomId, socket.id)) return;
    if (!whiteboard.isOwner(roomId, socket.id)) return denied(); // only the person drawing may clear

    const now = Date.now();
    if (now - clearWindowStart >= CLEAR_LIMIT_WINDOW_MS) {
      clearWindowStart = now;
      clearCount = 0;
    }
    clearCount += 1;
    if (clearCount > CLEAR_LIMIT_COUNT) return;

    whiteboard.clear(roomId);
    socket.to(roomId).emit('draw-clear', { socketId: socket.id, name: socket.user.name });
  });

  socket.on('draw', (payload) => {
    const roomId = socket.data.roomId;
    if (!roomId || !state.isInRoom(roomId, socket.id)) return;
    if (!whiteboard.isOwner(roomId, socket.id)) return denied(); // somebody else has the board
    if (!payload || typeof payload !== 'object') return;

    const { strokeId, color, size, points, done } = payload;
    if (typeof strokeId !== 'string' || !strokeId || strokeId.length > MAX_ID_LENGTH) return;
    if (typeof color !== 'string' || !COLOR_PATTERN.test(color)) return;
    if (typeof size !== 'number' || !Number.isFinite(size)) return;
    if (!Array.isArray(points) || points.length > MAX_POINTS_PER_MESSAGE) return;
    if (points.length === 0 && done !== true) return; // nothing to draw and not the end

    const clean = [];
    for (const p of points) {
      if (!p || typeof p.x !== 'number' || typeof p.y !== 'number') return;
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
      clean.push({ x: clamp01(p.x), y: clamp01(p.y) });
    }

    const now = Date.now();
    if (now - windowStart >= RATE_LIMIT_WINDOW_MS) {
      windowStart = now;
      count = 0;
    }
    count += 1;
    if (count > RATE_LIMIT_COUNT) return; // too fast: drop

    const piece = {
      strokeId,
      color,
      size: Math.min(MAX_SIZE, Math.max(MIN_SIZE, size)),
      points: clean,
      done: done === true,
    };
    whiteboard.touch(roomId, socket.id); // the turn is in use
    whiteboard.addPiece(roomId, socket.id, piece); // keep it for people who join later
    socket.to(roomId).emit('draw', { socketId: socket.id, ...piece });
  });
};
