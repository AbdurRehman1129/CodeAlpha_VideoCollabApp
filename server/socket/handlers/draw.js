const state = require('../roomState');
const whiteboard = require('../whiteboardState');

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

module.exports = (io, socket) => {
  let windowStart = Date.now();
  let count = 0;
  let clearWindowStart = Date.now();
  let clearCount = 0;

  socket.on('draw-clear', () => {
    const roomId = socket.data.roomId;
    if (!roomId || !state.isInRoom(roomId, socket.id)) return;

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
    whiteboard.addPiece(roomId, socket.id, piece); // keep it for people who join later
    socket.to(roomId).emit('draw', { socketId: socket.id, ...piece });
  });
};
