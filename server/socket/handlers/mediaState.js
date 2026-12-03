const state = require('../roomState');

// Tells everyone in the room whether my microphone / camera are on, so they can show
// the muted badge and the "camera off" avatar.
//   client -> server: media-state { micOn: boolean, cameraOn: boolean, sharing?: boolean }
//   server -> others: media-state { socketId, micOn, cameraOn, sharing }
// The state is also kept on the user object, so people who join later receive it
// inside 'existing-users'.
module.exports = (io, socket) => {
  socket.on('media-state', (payload) => {
    const roomId = socket.data.roomId;
    if (!roomId || !state.isInRoom(roomId, socket.id)) return;

    const micOn = payload && payload.micOn;
    const cameraOn = payload && payload.cameraOn;
    if (typeof micOn !== 'boolean' || typeof cameraOn !== 'boolean') return;

    const sharing = payload.sharing === true; // is this person sharing their screen?

    state.updateUser(roomId, socket.id, { micOn, cameraOn, sharing });
    socket.to(roomId).emit('media-state', { socketId: socket.id, micOn, cameraOn, sharing });
  });
};
