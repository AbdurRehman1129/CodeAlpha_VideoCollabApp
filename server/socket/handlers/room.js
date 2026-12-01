const Room = require('../../models/Room');
const state = require('../roomState');

// Client -> server:  join-room { roomId } (with ack),  leave-room
// Server -> client:  existing-users [..]  (to the joiner)
//                    user-joined {..}     (to everyone already in the room)
//                    user-left {..}       (to everyone still in the room)
module.exports = (io, socket) => {
  const leaveCurrentRoom = () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;

    const user = state.removeUser(roomId, socket.id);
    socket.leave(roomId);
    socket.data.roomId = null;

    if (user) {
      io.to(roomId).emit('user-left', user); // the leaver is no longer in the room
      console.log(`${user.name} left room ${roomId} (${state.getUserCount(roomId)} remaining)`);
    }
  };

  socket.on('join-room', async (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};

    try {
      const raw = typeof payload === 'string' ? payload : payload && payload.roomId;
      const roomId = String(raw || '').toLowerCase().trim();
      if (!roomId) return reply({ ok: false, message: 'Room ID is required' });

      // Already in this room: just resend who is here
      if (socket.data.roomId === roomId) {
        const others = state.getUsers(roomId).filter((u) => u.socketId !== socket.id);
        socket.emit('existing-users', others);
        return reply({ ok: true, roomId });
      }

      const room = await Room.findOne({ roomId });
      if (!room) return reply({ ok: false, message: 'Room not found' });

      // The socket may have disconnected while we were waiting for the database
      if (socket.disconnected) return;

      // Everything below is synchronous, so two people cannot squeeze past the limit
      if (state.isFull(roomId)) {
        return reply({
          ok: false,
          message: `Room is full (max ${state.MAX_USERS_PER_ROOM} participants)`,
        });
      }

      leaveCurrentRoom(); // a socket can only be in one room at a time

      const me = { socketId: socket.id, userId: socket.user.id, name: socket.user.name };
      const existing = state.getUsers(roomId);

      state.addUser(roomId, me);
      socket.data.roomId = roomId;
      socket.join(roomId);

      socket.to(roomId).emit('user-joined', me);
      socket.emit('existing-users', existing);
      reply({ ok: true, roomId });

      console.log(`${me.name} joined room ${roomId} (${state.getUserCount(roomId)} in room)`);
    } catch (err) {
      console.error('join-room error:', err.message);
      reply({ ok: false, message: 'Could not join the room' });
    }
  });

  socket.on('leave-room', (ack) => {
    leaveCurrentRoom();
    if (typeof ack === 'function') ack({ ok: true });
  });

  // Tab closed, network lost, logout, etc.
  socket.on('disconnect', leaveCurrentRoom);
};
