const crypto = require('crypto');
const state = require('../roomState');

// Room text chat.
//   client -> server: chat-message { text }   (with ack: { ok, message? })
//   server -> everyone in the room (sender included):
//       chat-message { id, socketId, userId, name, text, ts }
//
// Phase 29: messages are end-to-end encrypted in the browser (AES-GCM, key in the invite
// link's #fragment). `text` is a base64url string: IV (12 bytes) + ciphertext + tag (16 bytes).
// The server relays it without being able to read it, and refuses anything that does not look
// like that, so a broken or old client cannot put plain text on the wire.
//
// The server adds the sender's identity and the time itself, so nobody can pretend to be
// somebody else. Set LOG_CHAT=true in server/.env to print each message as the server sees
// it (a demo that it is only ciphertext). Off by default.

const LOG_CHAT = process.env.LOG_CHAT === 'true';
const MAX_TEXT_LENGTH = 6000; // 1000 characters can be up to ~3000 bytes, plus base64 growth
const MIN_TEXT_LENGTH = 38; // base64url of 12 byte IV + 16 byte tag (empty message)
const CIPHERTEXT_PATTERN = /^[A-Za-z0-9_-]+$/;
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

    if (text.length < MIN_TEXT_LENGTH || !CIPHERTEXT_PATTERN.test(text)) {
      return reply({ ok: false, message: 'Messages must be encrypted' });
    }

    const now = Date.now();
    recent = recent.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
    if (recent.length >= RATE_LIMIT_COUNT) {
      return reply({ ok: false, message: 'You are sending messages too fast' });
    }
    recent.push(now);

    if (LOG_CHAT) console.log(`[chat] ${socket.user.name} in ${roomId}: ${text.slice(0, 60)}...`);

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
