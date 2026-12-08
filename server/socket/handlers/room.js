const Room = require('../../models/Room');
const state = require('../roomState');
const whiteboard = require('../whiteboardState');
const { createLimiter } = require('../limiter');

const ROOM_ID_PATTERN = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/; // same format the REST API creates

// false (default): one session per account per room. Joining again (second tab, refresh,
// another device) ends the older session. Set ALLOW_DUPLICATE_SESSIONS=true in server/.env
// to let one account join the same room several times (handy for testing with one login).
const ALLOW_DUPLICATE_SESSIONS = process.env.ALLOW_DUPLICATE_SESSIONS === 'true';

// Client -> server:  join-room { roomId } (with ack),  leave-room
// Server -> client:  existing-users [..]  (to the joiner)
//                    user-joined {..}     (to everyone already in the room)
//                    user-left {..}       (to everyone still in the room)
//                    whiteboard-history { reset, strokes }  (to the joiner, one or more messages:
//                                         what was drawn before they came, Phase 27)
module.exports = (io, socket) => {
  const allowJoin = createLimiter(10, 10000); // join attempts hit the database: 10 per 10 seconds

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
      if (typeof raw !== 'string') return reply({ ok: false, message: 'Room ID is required' });
      const roomId = raw.toLowerCase().trim();
      if (!roomId) return reply({ ok: false, message: 'Room ID is required' });
      if (!allowJoin()) return reply({ ok: false, message: 'Too many attempts, wait a moment' });
      if (!ROOM_ID_PATTERN.test(roomId)) return reply({ ok: false, message: 'Room not found' });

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

      // Same account joining again: end the older session first
      if (!ALLOW_DUPLICATE_SESSIONS) {
        state
          .getUsers(roomId)
          .filter((u) => u.userId === socket.user.id && u.socketId !== socket.id)
          .forEach((old) => {
            state.removeUser(roomId, old.socketId);
            const oldSocket = io.sockets.sockets.get(old.socketId);
            if (oldSocket) {
              oldSocket.data.roomId = null;
              oldSocket.leave(roomId);
              oldSocket.emit('session-replaced', { roomId });
            }
            io.to(roomId).emit('user-left', old);
            console.log(`${old.name}'s older session in room ${roomId} was replaced`);
          });
      }

      // Everything below is synchronous, so two people cannot squeeze past the limit
      if (state.isFull(roomId)) {
        return reply({
          ok: false,
          message: `Room is full (max ${state.MAX_USERS_PER_ROOM} participants)`,
        });
      }

      leaveCurrentRoom(); // a socket can only be in one room at a time

      const me = {
        socketId: socket.id,
        userId: socket.user.id,
        name: socket.user.name,
        micOn: true,
        cameraOn: true,
        sharing: false,
      };
      const existing = state.getUsers(roomId);

      state.addUser(roomId, me);
      socket.data.roomId = roomId;
      socket.join(roomId);

      socket.to(roomId).emit('user-joined', me);
      socket.emit('existing-users', existing);
      // Phase 27: send the drawing so far. Taken in the same synchronous block as the join,
      // so every later 'draw' message arrives AFTER it and nothing is missed or doubled.
      whiteboard.getHistoryBatches(roomId).forEach((batch) => socket.emit('whiteboard-history', batch));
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
