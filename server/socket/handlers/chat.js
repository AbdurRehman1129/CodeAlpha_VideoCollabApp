const crypto = require('crypto');
const state = require('../roomState');

// Room text chat.
//   client -> server: chat-message { text }   (with ack: { ok, message? })
//   server -> everyone in the room (sender included):
//       chat-message { id, socketId, userId, name, text, ts }
//
// The server adds the sender's identity and the time itself, so nobody can pretend to be
// somebody else. It never logs message text: in Phase 29 the text becomes ciphertext, and
// the server must keep treating it as an opaque string.

const MAX_TEXT_LENGTH = 4000; // generous on purpose: encrypted text is longer than plain text
const RATE_LIMIT_COUNT = 10; // at most 10 messages ...
const RATE_LIMIT_WINDOW_MS = 5000; // ... per 5 seconds per connection

module.exports = (io, socket) => {
  let recent = []; // timestamps of my latest messages

  socket.on('chat-message', (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};

    const roomId = socket.data.roomId;
    if (!roomId || !state.isInRoom(roomId, socket.id)) {
      return reply({ ok: false, message: 'You are not in a room' });
    }

    const raw = payload && payload.text;
    if (typeof raw !== 'string') return reply({ ok: false, message: 'Invalid message' });
    const text = raw.trim();
    if (!text) return reply({ ok: false, message: 'Message is empty' });
    if (text.length > MAX_TEXT_LENGTH) {
      return reply({ ok: false, message: `Message is too long (max ${MAX_TEXT_LENGTH} characters)` });
    }

    const now = Date.now();
    recent = recent.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
    if (recent.length >= RATE_LIMIT_COUNT) {
      return reply({ ok: false, message: 'You are sending messages too fast' });
    }
    recent.push(now);

    io.to(roomId).emit('chat-message', {
      id: crypto.randomUUID(),
      socketId: socket.id,
      userId: socket.user.id,
      name: socket.user.name,
      text,
      ts: now,
    });
    reply({ ok: true });
  });
};
