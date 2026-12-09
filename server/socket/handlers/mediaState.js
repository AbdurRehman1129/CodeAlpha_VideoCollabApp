const state = require('../roomState');
const { createLimiter } = require('../limiter');

// Tells everyone in the room whether my microphone / camera are on, so they can show
// the muted badge and the "camera off" avatar. It also carries "I am sharing my screen".
//   client -> server: media-state { micOn: boolean, cameraOn: boolean, sharing?: boolean }
//   server -> others: media-state { socketId, micOn, cameraOn, sharing }
//   server -> sender: share-denied { by: <name> }   (someone else is already sharing)
// The state is also kept on the user object, so people who join later receive it
// inside 'existing-users'.
//
// Phase 19 rule: only ONE person can share their screen at a time. The server decides,
// because two people can click "Share" in the same second and only the server sees both.
module.exports = (io, socket) => {
  const allow = createLimiter(30, 5000); // toggling mic/camera/share: 30 per 5 seconds is plenty

  socket.on('media-state', (payload) => {
    const roomId = socket.data.roomId;
    if (!roomId || !state.isInRoom(roomId, socket.id)) return;

    let micOn = payload && payload.micOn;
    let cameraOn = payload && payload.cameraOn;
    if (typeof micOn !== 'boolean' || typeof cameraOn !== 'boolean') return;
    if (!allow()) return;

    // Locked by the host: whatever the client claims, it is off
    const me = state.getUser(roomId, socket.id);
    if (me.micLocked) micOn = false;
    if (me.camLocked) cameraOn = false;

    let sharing = payload.sharing === true; // does this person want to share their screen?

    if (sharing) {
      const other = state
        .getUsers(roomId)
        .find((u) => u.sharing === true && u.socketId !== socket.id);
      if (other) {
        sharing = false; // first one wins
        socket.emit('share-denied', { by: other.name });
        console.log(`${socket.user.name}'s screen share in room ${roomId} denied (${other.name} is sharing)`);
      }
    }

    state.updateUser(roomId, socket.id, { micOn, cameraOn, sharing });
    socket.to(roomId).emit('media-state', { socketId: socket.id, micOn, cameraOn, sharing });
  });
};
