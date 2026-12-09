const Room = require('../../models/Room');
const state = require('../roomState');
const { createLimiter } = require('../limiter');

// Host controls, like a professional meeting app.
//   client (host) -> server: host-control { to: <socketId>, action }  (with ack)
//     'mute' / 'camera-off'   switch it off AND lock it: the person cannot turn it back on
//     'unmute' / 'camera-on'  remove the lock only. The person decides when to switch on
//                             (nobody can switch on your microphone or camera for you)
//     'remove'                take the person out; they need the host's approval to return
//   server -> room:    user-locks { socketId, micLocked, camLocked, micOn, cameraOn, by }
//   server -> removed: removed-from-room { roomId, by }
const LOCKS = {
  mute: { mic: true },
  unmute: { mic: false },
  'camera-off': { camera: true },
  'camera-on': { camera: false },
};

module.exports = (io, socket) => {
  const allow = createLimiter(20, 10000);

  // Every session of one account in this room
  const sessionsOf = (roomId, userId) => state.getUsers(roomId).filter((u) => u.userId === userId);

  const applyLocks = (roomId, target, change) => {
    const locks = state.setLocks(roomId, target.userId, change);
    sessionsOf(roomId, target.userId).forEach((u) => {
      const patch = { micLocked: locks.mic, camLocked: locks.camera };
      if (locks.mic) patch.micOn = false;
      if (locks.camera) patch.cameraOn = false;
      const next = state.updateUser(roomId, u.socketId, patch);
      io.to(roomId).emit('user-locks', {
        socketId: u.socketId,
        micLocked: next.micLocked,
        camLocked: next.camLocked,
        micOn: next.micOn,
        cameraOn: next.cameraOn,
        by: socket.user.name,
      });
    });
  };

  const removeFromRoom = async (roomId, target) => {
    // Saved first: even a very fast rejoin must find that the approval is gone
    await Room.updateOne(
      { roomId },
      { $pull: { admitted: target.userId }, $addToSet: { removed: target.userId } }
    );
    sessionsOf(roomId, target.userId).forEach((u) => {
      state.removeUser(roomId, u.socketId);
      const s = io.sockets.sockets.get(u.socketId);
      if (s) {
        s.data.roomId = null;
        s.leave(roomId);
        s.emit('removed-from-room', { roomId, by: socket.user.name });
      }
      io.to(roomId).emit('user-left', u);
    });
    console.log(`${target.name} was removed from room ${roomId}`);
  };

  socket.on('host-control', async (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    try {
      const roomId = socket.data.roomId;
      const me = roomId && state.getUser(roomId, socket.id);
      if (!me || !me.isHost) return reply({ ok: false, message: 'Only the host can do this' });
      if (!allow()) return reply({ ok: false, message: 'Too many actions, wait a moment' });

      const to = payload && payload.to;
      const action = payload && payload.action;
      if (typeof to !== 'string' || to.length > 64 || to === socket.id) {
        return reply({ ok: false, message: 'Invalid request' });
      }
      if (action !== 'remove' && !Object.prototype.hasOwnProperty.call(LOCKS, action)) {
        return reply({ ok: false, message: 'Invalid action' });
      }
      const target = state.getUser(roomId, to);
      if (!target) return reply({ ok: false, message: 'That person has left' });
      if (target.isHost) return reply({ ok: false, message: 'The host cannot be controlled' });

      if (action === 'remove') await removeFromRoom(roomId, target);
      else applyLocks(roomId, target, LOCKS[action]);
      reply({ ok: true });
    } catch (err) {
      console.error('host-control error:', err.message);
      reply({ ok: false, message: 'Something went wrong' });
    }
  });
};
