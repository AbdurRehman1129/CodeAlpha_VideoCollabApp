const Room = require('../../models/Room');
const lifecycle = require('../../services/roomLifecycle');
const state = require('../roomState');
const whiteboard = require('../whiteboardState');
const { createLimiter } = require('../limiter');

const ROOM_ID_PATTERN = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/; // same format the REST API creates
const ROOM_GONE = 'This meeting has ended or the room ID is not valid';

// false (default): one session per account per room. Joining again (second tab, refresh,
// another device) ends the older session. Set ALLOW_DUPLICATE_SESSIONS=true in server/.env
// to let one account join the same room several times (handy for testing with one login).
const ALLOW_DUPLICATE_SESSIONS = process.env.ALLOW_DUPLICATE_SESSIONS === 'true';

// true (default): everybody except the host must be let in by the host ("waiting room").
// Set ROOM_REQUIRE_APPROVAL=false to switch it off (handy for testing with several accounts).
const REQUIRE_APPROVAL = process.env.ROOM_REQUIRE_APPROVAL !== 'false';

// Client -> server:  join-room { roomId } (with ack),  leave-room,  end-room (host)
//                    admit-user { socketId } / deny-user { socketId }   (host, with ack)
// Server -> client:  existing-users [..]  (to the joiner)
//                    user-joined {..}     (to everyone already in the room)
//                    user-left {..}       (to everyone still in the room)
//                    whiteboard-history { reset, strokes }  (to the joiner, one or more messages:
//                                         what was drawn before they came, Phase 27)
//
// Waiting room:
//   join-room by someone the host has not let in -> ack { ok: true, waiting: true }
//   server -> host:   waiting-list [..]  (when the host joins: everybody waiting right now)
//                     join-request { socketId, userId, name }       (a new person is waiting)
//                     join-request-cancelled { socketId }           (they left / asked again)
//   server -> guest:  join-approved { roomId }  (the guest then sends join-room again and gets in)
//                     join-denied { roomId }
module.exports = (io, socket) => {
  const allowJoin = createLimiter(10, 10000); // join attempts hit the database: 10 per 10 seconds
  const allowDecision = createLimiter(30, 10000); // admit / deny clicks

  // The host's own sockets that are inside the room right now
  const tellHost = (roomId, hostId, event, data) => {
    state
      .getUsers(roomId)
      .filter((u) => u.userId === hostId)
      .forEach((u) => io.to(u.socketId).emit(event, data));
  };

  // This socket asked to join and is waiting: take it off the list (it left, or got in)
  const cancelWaiting = () => {
    const roomId = socket.data.waitingRoomId;
    if (!roomId) return;
    socket.data.waitingRoomId = null;
    const entry = state.removeWaiting(roomId, socket.id);
    if (entry) {
      state
        .getUsers(roomId)
        .filter((u) => u.isHost)
        .forEach((u) => io.to(u.socketId).emit('join-request-cancelled', { socketId: socket.id }));
    }
  };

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
    // Last person gone: the room starts its countdown to deletion (services/roomLifecycle.js)
    if (state.getUserCount(roomId) === 0) lifecycle.markEmpty(roomId);
  };

  socket.on('join-room', async (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};

    try {
      const raw = typeof payload === 'string' ? payload : payload && payload.roomId;
      if (typeof raw !== 'string') return reply({ ok: false, message: 'Room ID is required' });
      const roomId = raw.toLowerCase().trim();
      if (!roomId) return reply({ ok: false, message: 'Room ID is required' });
      if (!allowJoin()) return reply({ ok: false, message: 'Too many attempts, wait a moment' });
      if (!ROOM_ID_PATTERN.test(roomId)) return reply({ ok: false, message: ROOM_GONE });

      // Already in this room: just resend who is here
      if (socket.data.roomId === roomId) {
        const others = state.getUsers(roomId).filter((u) => u.socketId !== socket.id);
        socket.emit('existing-users', others);
        return reply({ ok: true, roomId });
      }

      // Does the room exist, who is the host and has this person been let in before?
      const found = await Room.findOne({ roomId }).select('host admitted removed');
      if (!found) return reply({ ok: false, message: ROOM_GONE });
      if (socket.disconnected) return;

      const hostId = String(found.host);
      const isHost = hostId === socket.user.id;
      const listed = (list) => (list || []).some((id) => String(id) === socket.user.id);
      const approved =
        isHost || (!listed(found.removed) && (!REQUIRE_APPROVAL || listed(found.admitted)));

      if (!approved) {
        if (state.isDenied(roomId, socket.user.id)) {
          return reply({ ok: false, message: 'The host declined your request. Try again in a minute.' });
        }
        if (socket.data.waitingRoomId && socket.data.waitingRoomId !== roomId) cancelWaiting();

        const entry = {
          socketId: socket.id,
          userId: socket.user.id,
          name: socket.user.name,
          requestedAt: Date.now(),
        };
        const added = state.addWaiting(roomId, entry);
        if (!added.ok) return reply({ ok: false, message: 'Too many people are waiting to join' });

        socket.data.waitingRoomId = roomId;
        added.replaced.forEach((old) => tellHost(roomId, hostId, 'join-request-cancelled', { socketId: old.socketId }));
        tellHost(roomId, hostId, 'join-request', entry);
        console.log(`${entry.name} is waiting to join room ${roomId}`);
        return reply({ ok: true, waiting: true, roomId });
      }

      // Atomic: marks the room as in use, so the cleanup cannot delete it under our feet
      const room = await lifecycle.markActive(roomId);
      if (!room) return reply({ ok: false, message: ROOM_GONE });

      if (room.endsAt && room.endsAt <= new Date()) return reply({ ok: false, message: ROOM_GONE });
      let { startedAt, endsAt } = room;
      if (!startedAt) {
        // The clock starts when the first person gets in
        startedAt = new Date();
        if (room.durationMinutes) endsAt = new Date(+startedAt + room.durationMinutes * 60000);
        await Room.updateOne({ roomId, startedAt: null }, { startedAt, endsAt });
      }

      // The socket may have disconnected while we were waiting for the database
      if (socket.disconnected) {
        lifecycle.markEmpty(roomId);
        return;
      }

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
      const limit = room.maxUsers || state.MAX_USERS_PER_ROOM;
      if (state.getUserCount(roomId) >= limit) {
        return reply({
          ok: false,
          message: `Room is full (max ${limit} participants)`,
        });
      }

      leaveCurrentRoom(); // a socket can only be in one room at a time
      cancelWaiting(); // it may have been on the waiting list

      const locks = state.getLocks(roomId, socket.user.id);
      const me = {
        socketId: socket.id,
        userId: socket.user.id,
        name: socket.user.name,
        avatar: socket.user.avatar,
        micOn: !locks.mic,
        cameraOn: !locks.camera,
        micLocked: locks.mic,
        camLocked: locks.camera,
        sharing: false,
        isHost, // set by the server only, so nobody can claim to be the host
      };
      const existing = state.getUsers(roomId);

      state.addUser(roomId, me);
      socket.data.roomId = roomId;
      socket.join(roomId);

      socket.to(roomId).emit('user-joined', me);
      // My own locks first (also clears old ones left on screen after a server restart)
      socket.emit('user-locks', { socketId: socket.id, micLocked: locks.mic, camLocked: locks.camera });
      socket.emit('existing-users', existing);
      socket.emit('room-timer', { startedAt: +startedAt, endsAt: endsAt ? +endsAt : null, now: Date.now() });
      // Phase 27: send the drawing so far. Taken in the same synchronous block as the join,
      // so every later 'draw' message arrives AFTER it and nothing is missed or doubled.
      whiteboard.getHistoryBatches(roomId).forEach((batch) => socket.emit('whiteboard-history', batch));
      socket.emit('board-state', whiteboard.getControl(roomId)); // who holds the board right now
      // The host also learns who is waiting at the door
      if (isHost) socket.emit('waiting-list', state.getWaiting(roomId));
      reply({ ok: true, roomId });

      console.log(`${me.name} joined room ${roomId} (${state.getUserCount(roomId)} in room)`);
    } catch (err) {
      console.error('join-room error:', err.message);
      reply({ ok: false, message: 'Could not join the room' });
    }
  });

  // ---- Host: let a waiting person in, or turn them away ----
  const decide = (event, handler) => {
    socket.on(event, async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        const roomId = socket.data.roomId;
        const me = roomId && state.getUser(roomId, socket.id);
        if (!me || !me.isHost) return reply({ ok: false, message: 'Only the host can do this' });
        if (!allowDecision()) return reply({ ok: false, message: 'Too many clicks, wait a moment' });

        const targetId = payload && payload.socketId;
        if (typeof targetId !== 'string' || targetId.length > 64) return reply({ ok: false, message: 'Invalid request' });
        const entry = state.getWaitingUser(roomId, targetId);
        if (!entry) return reply({ ok: false, message: 'This request is no longer there' });

        await handler(roomId, entry, reply);
      } catch (err) {
        console.error(`${event} error:`, err.message);
        reply({ ok: false, message: 'Something went wrong' });
      }
    });
  };

  decide('admit-user', async (roomId, entry, reply) => {
    // Saved in the database: the guest can refresh or reconnect later without asking again
    const result = await Room.updateOne({ roomId }, { $addToSet: { admitted: entry.userId }, $pull: { removed: entry.userId } });
    if (!result.matchedCount) return reply({ ok: false, message: ROOM_GONE });

    state.removeWaiting(roomId, entry.socketId);
    const guest = io.sockets.sockets.get(entry.socketId);
    if (guest) guest.data.waitingRoomId = null;
    io.to(entry.socketId).emit('join-approved', { roomId });
    console.log(`${entry.name} was let into room ${roomId}`);
    reply({ ok: true });
  });

  decide('deny-user', async (roomId, entry, reply) => {
    state.removeWaiting(roomId, entry.socketId);
    state.denyUser(roomId, entry.userId);
    const guest = io.sockets.sockets.get(entry.socketId);
    if (guest) guest.data.waitingRoomId = null;
    io.to(entry.socketId).emit('join-denied', { roomId });
    console.log(`${entry.name} was turned away from room ${roomId}`);
    reply({ ok: true });
  });

  socket.on('leave-room', (ack) => {
    cancelWaiting();
    leaveCurrentRoom();
    if (typeof ack === 'function') ack({ ok: true });
  });

  // Host only: end the meeting for everyone. The room ID is deleted at once, so the link
  // stops working (like "End meeting for all" in Meet / Zoom / Teams).
  socket.on('end-room', async (ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    try {
      const roomId = socket.data.roomId;
      if (!roomId) return reply({ ok: false, message: 'You are not in a room' });

      const room = await Room.findOne({ roomId }).select('host');
      if (!room) return reply({ ok: false, message: ROOM_GONE });
      if (String(room.host) !== socket.user.id) {
        return reply({ ok: false, message: 'Only the host can end the meeting for everyone' });
      }

      await Room.deleteOne({ roomId });
      state.clearLocks(roomId);

      // Tell everybody (people still waiting too), then clear the room's memory
      io.to(roomId).emit('room-ended', { roomId, by: socket.user.name });
      state.clearWaiting(roomId).forEach((w) => {
        io.to(w.socketId).emit('room-ended', { roomId, by: socket.user.name });
        const s = io.sockets.sockets.get(w.socketId);
        if (s) s.data.waitingRoomId = null;
      });
      state.getUsers(roomId).forEach((u) => {
        const s = io.sockets.sockets.get(u.socketId);
        if (s) {
          s.data.roomId = null;
          s.leave(roomId);
        }
        state.removeUser(roomId, u.socketId);
      });
      console.log(`${socket.user.name} ended room ${roomId} for everyone`);
      reply({ ok: true });
    } catch (err) {
      console.error('end-room error:', err.message);
      reply({ ok: false, message: 'Could not end the meeting' });
    }
  });

  // Tab closed, network lost, logout, etc.
  socket.on('disconnect', () => {
    cancelWaiting();
    leaveCurrentRoom();
  });
};
