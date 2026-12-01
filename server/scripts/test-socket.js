// Usage:
//   node scripts/test-socket.js <jwt-token>   -> should connect
//   node scripts/test-socket.js               -> should be rejected (no token)
//   node scripts/test-socket.js bad.token     -> should be rejected (invalid token)
const { io } = require('socket.io-client');

const token = process.argv[2];
const url = process.env.SOCKET_URL || 'http://localhost:5000';

const socket = io(url, {
  auth: token ? { token } : {},
  reconnection: false,
  transports: ['websocket'],
});

const timer = setTimeout(() => {
  console.log('TIMEOUT: no response from server (is it running?)');
  process.exit(2);
}, 5000);

socket.on('connect', () => {
  console.log(`CONNECTED (id: ${socket.id})`);
  socket.emit('whoami', (user) => {
    console.log('Server says you are:', user);
    clearTimeout(timer);
    socket.disconnect();
    process.exit(0);
  });
});

socket.on('connect_error', (err) => {
  console.log('REJECTED:', err.message);
  clearTimeout(timer);
  process.exit(1);
});
