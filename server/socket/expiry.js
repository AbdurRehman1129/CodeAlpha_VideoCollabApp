const Room = require('../models/Room');
const state = require('./roomState');

// Ends meetings whose time limit has passed. Reads the database, so it survives restarts
const endExpired = async (io) => {
  const rooms = await Room.find({ endsAt: { $lte: new Date() } }).select('roomId');
  for (const { roomId } of rooms) {
    await Room.deleteOne({ roomId });
    const info = { roomId, by: 'The time limit' };
    state.clearWaiting(roomId).forEach((w) => io.to(w.socketId).emit('room-ended', info));
    io.to(roomId).emit('room-ended', info);
    state.getUsers(roomId).forEach((u) => {
      const s = io.sockets.sockets.get(u.socketId);
      if (s) {
        s.data.roomId = null;
        s.leave(roomId);
      }
      state.removeUser(roomId, u.socketId);
    });
    state.clearLocks(roomId);
  }
};

module.exports = (io) =>
  setInterval(() => {
    endExpired(io).catch((err) => console.error('expiry error:', err.message));
  }, 10000).unref();
