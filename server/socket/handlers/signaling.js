const state = require('../roomState');
const { createLimiter } = require('../limiter');

// WebRTC signaling relay. The server never looks inside the payloads, it only forwards
// them to one specific user in the same room.
//   offer         { to, sdp: { type: 'offer',  sdp } }
//   answer        { to, sdp: { type: 'answer', sdp } }
//   ice-candidate { to, candidate: { candidate, sdpMid, sdpMLineIndex } }
// The target receives the same event with { from: <sender socketId>, ... }.

const validSdp = (type) => (sdp) =>
  !!sdp &&
  typeof sdp === 'object' &&
  sdp.type === type &&
  typeof sdp.sdp === 'string' &&
  sdp.sdp.length < 100000;

const validCandidate = (c) =>
  !!c &&
  typeof c === 'object' &&
  typeof c.candidate === 'string' &&
  c.candidate.length < 2000 &&
  (c.sdpMid == null || typeof c.sdpMid === 'string') &&
  (c.sdpMLineIndex == null || Number.isInteger(c.sdpMLineIndex));

// A call between 5 people produces a few hundred signaling messages in the first seconds
// (ICE candidates). This is far above that, but stops a script from flooding the room.
const RATE_LIMIT_COUNT = 400;
const RATE_LIMIT_WINDOW_MS = 10000;

module.exports = (io, socket) => {
  const allow = createLimiter(RATE_LIMIT_COUNT, RATE_LIMIT_WINDOW_MS);

  const relay = (event, field, isValid) => {
    socket.on(event, (payload) => {
      const to = payload && payload.to;
      const data = payload && payload[field];
      const roomId = socket.data.roomId;

      if (!roomId || typeof to !== 'string' || to.length > 64 || to === socket.id) return;
      if (!isValid(data)) return;
      if (!allow()) return;
      // Both people must currently be in the same room
      if (!state.isInRoom(roomId, socket.id) || !state.isInRoom(roomId, to)) return;

      io.to(to).emit(event, { from: socket.id, [field]: data });
    });
  };

  relay('offer', 'sdp', validSdp('offer'));
  relay('answer', 'sdp', validSdp('answer'));
  relay('ice-candidate', 'candidate', validCandidate);
};
