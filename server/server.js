// Use public DNS so MongoDB Atlas SRV lookups don't time out on some networks
const dns = require('dns');
dns.setServers(['8.8.8.8', '1.1.1.1']);

require('dotenv').config();
const http = require('http');
const { checkEnvironment } = require('./config/security');
checkEnvironment(); // secrets must exist (and not be weak) before anything starts

const connectDB = require('./config/db');
const { initSocket } = require('./socket');
const app = require('./app');
const { getIceServers } = require('./config/ice');
const { startSweeper } = require('./services/roomLifecycle');

const server = http.createServer(app);
const PORT = process.env.PORT || 5000;

// Socket.io shares the same HTTP server and port
initSocket(server);

connectDB().then(() => {
  server.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
  // Shown in the terminal only, not on the website
  getIceServers().then(({ turn }) =>
    console.log(
      turn
        ? 'TURN relay available for calls across networks.'
        : 'No TURN server set up: calls between different networks may fail.'
    )
  );
  startSweeper(); // deletes finished and unused rooms (see services/roomLifecycle.js)
});
