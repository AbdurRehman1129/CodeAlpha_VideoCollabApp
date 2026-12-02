const state = require('../roomState');

// WebRTC signaling relay. The server never looks inside the SDP, it only forwards it
// to one specific user in the same room.
//   client -> server: offer  { to: socketId, sdp: { type: 'offer',  sdp: '...' } }
//   client -> server: answer { to: socketId, sdp: { type: 'answer', sdp: '...' } }
//   server -> target: offer / answer { from: socketId, sdp }
const validSdp = (sdp, type) =>
  sdp &&
  typeof sdp === 'object' &&
  sdp.type === type &&
  typeof sdp.sdp === 'string' &&
  sdp.sdp.length < 100000;

module.exports = (io, socket) => {
  const relay = (event) => {
    socket.on(event, (payload) => {
      const { to, sdp } = payload || {};
      const roomId = socket.data.roomId;

      if (!roomId || typeof to !== 'string' || !validSdp(sdp, event)) return;
      // Both people must currently be in the same room
      if (!state.isInRoom(roomId, socket.id) || !state.isInRoom(roomId, to)) return;

      io.to(to).emit(event, { from: socket.id, sdp });
    });
  };

  relay('offer');
  relay('answer');
};
