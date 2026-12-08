const state = require('../roomState');
const { createLimiter } = require('../limiter');

// The host can control another person's microphone and camera.
//   client (host) -> server: host-control { to: <socketId>, action }  (with ack)
//   server -> that person:   host-control { action, by: <host name> }
//
// Like Meet / Zoom / Teams, the two directions are not the same:
//   'mute'         the person's microphone is turned off right away
//   'camera-off'   the person's camera is turned off right away
//   'ask-unmute'   only a REQUEST: the person sees a prompt and decides
//   'ask-camera-on' only a REQUEST (nobody can switch on your microphone or camera for you,
//                   that would be a privacy problem)
const ACTIONS = new Set(['mute', 'camera-off', 'ask-unmute', 'ask-camera-on']);

module.exports = (io, socket) => {
  const allow = createLimiter(20, 10000);

  socket.on('host-control', (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};

    const roomId = socket.data.roomId;
    const me = roomId && state.getUser(roomId, socket.id);
    if (!me || !me.isHost) return reply({ ok: false, message: 'Only the host can do this' });
    if (!allow()) return reply({ ok: false, message: 'Too many actions, wait a moment' });

    const to = payload && payload.to;
    const action = payload && payload.action;
    if (typeof to !== 'string' || to.length > 64 || to === socket.id) {
      return reply({ ok: false, message: 'Invalid request' });
    }
    if (!ACTIONS.has(action)) return reply({ ok: false, message: 'Invalid action' });
    if (!state.getUser(roomId, to)) return reply({ ok: false, message: 'That person has left' });

    io.to(to).emit('host-control', { action, by: socket.user.name });
    reply({ ok: true });
  });
};
