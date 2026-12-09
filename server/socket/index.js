const { Server } = require('socket.io');
const { allowedOrigins, corsOrigin, isProduction } = require('../config/security');
const socketAuth = require('./auth');
const registerRoomHandlers = require('./handlers/room');
const registerSignalingHandlers = require('./handlers/signaling');
const registerMediaStateHandlers = require('./handlers/mediaState');
const registerChatHandlers = require('./handlers/chat');
const registerDrawHandlers = require('./handlers/draw');
const registerHostControlHandlers = require('./handlers/hostControl');

const initSocket = (httpServer) => {
  const io = new Server(httpServer, {
    // Detect dead connections faster (default is about 45s), so ghost participants
    // disappear quickly after a network drop.
    pingInterval: 10000,
    pingTimeout: 8000,
    // The largest message a client may send: SDP (<100 KB) is the biggest legitimate one
    maxHttpBufferSize: 200 * 1024,
    cors: { origin: corsOrigin, credentials: true },
    // In production only our own website may open a socket. (Not in development: with
    // `npm run dev:lan` the page is opened from the computer's LAN address.)
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      if (!isProduction() || !origin) return callback(null, true);
      callback(null, allowedOrigins().includes(origin));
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
    registerHostControlHandlers(io, socket);

    socket.on('disconnect', (reason) => {
      console.log(`Socket disconnected: ${socket.user.name} (${socket.id}) - ${reason}`);
    });
  });

  require('./expiry')(io);

  return io;
};

module.exports = { initSocket };
