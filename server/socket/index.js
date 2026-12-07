const { Server } = require('socket.io');
const socketAuth = require('./auth');
const registerRoomHandlers = require('./handlers/room');
const registerSignalingHandlers = require('./handlers/signaling');
const registerMediaStateHandlers = require('./handlers/mediaState');
const registerChatHandlers = require('./handlers/chat');
const registerDrawHandlers = require('./handlers/draw');

const initSocket = (httpServer) => {
  const io = new Server(httpServer, {
    // Detect dead connections faster (default is about 45s), so ghost participants
    // disappear quickly after a network drop.
    pingInterval: 10000,
    pingTimeout: 8000,
    cors: {
      origin: process.env.CLIENT_URL || 'http://localhost:5173',
      credentials: true,
    },
  });

  // Reject anyone without a valid JWT before the connection is accepted
  io.use(socketAuth);

  io.on('connection', (socket) => {
    console.log(`Socket connected: ${socket.user.name} (${socket.id})`);

    // Test helper: returns the authenticated user (used by scripts/test-socket.js)
    socket.on('whoami', (ack) => {
      if (typeof ack === 'function') ack(socket.user);
    });

    registerRoomHandlers(io, socket);
    registerSignalingHandlers(io, socket);
    registerMediaStateHandlers(io, socket);
    registerChatHandlers(io, socket);
    registerDrawHandlers(io, socket);

    socket.on('disconnect', (reason) => {
      console.log(`Socket disconnected: ${socket.user.name} (${socket.id}) - ${reason}`);
    });
  });

  return io;
};

module.exports = { initSocket };
