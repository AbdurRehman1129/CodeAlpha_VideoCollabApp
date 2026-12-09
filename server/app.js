const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const mongoose = require('mongoose');
const { corsOrigin } = require('./config/security');
const { apiLimiter } = require('./middleware/rateLimit');
const authRoutes = require('./routes/auth');
const roomRoutes = require('./routes/rooms');
const iceRoutes = require('./routes/ice');

// The Express app (REST API). server.js adds Socket.io and starts listening.
const app = express();

// Behind a reverse proxy (Render, Railway, Nginx) set TRUST_PROXY=1 so req.ip is the visitor's
// address and rate limiting works per visitor. Leave it unset when there is no proxy: anybody
// could otherwise fake their address with an X-Forwarded-For header.
if (process.env.TRUST_PROXY) {
  const value = Number(process.env.TRUST_PROXY);
  app.set('trust proxy', Number.isInteger(value) ? value : process.env.TRUST_PROXY);
}

// Security headers (X-Content-Type-Options, Strict-Transport-Security, X-Frame-Options ...)
// and no "X-Powered-By: Express". The frontend is a separate site and calls this API with
// CORS, so cross-origin resource loading must stay allowed.
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

app.use(cors({ origin: corsOrigin, credentials: true }));
// The profile picture is a ~256px image sent as a data URL, so that one route gets a bigger limit
app.use('/api/profile/avatar', express.json({ limit: '120kb' }));
app.use(express.json({ limit: '10kb' })); // no request here needs more than a few hundred bytes

// The address of the API itself, so opening it in a browser shows that it is alive
app.get('/', (req, res) => res.json({ status: 'ok', service: 'VideoCollab API', health: '/api/health' }));

// Health check: used for testing now and for deployment later
app.get('/api/health', (req, res) => {
  const states = ['disconnected', 'connected', 'connecting', 'disconnecting'];
  res.json({
    status: 'ok',
    message: 'VideoCollab server is running',
    database: states[mongoose.connection.readyState],
    time: new Date().toISOString(),
  });
});

// Routes
app.use('/api', apiLimiter);
app.use('/api/auth', authRoutes);
app.use('/api/profile', require('./routes/profile'));
app.use('/api/rooms', roomRoutes);
app.use('/api/ice-servers', iceRoutes);

// 404 for unknown API routes
app.use('/api', (req, res) => {
  res.status(404).json({ message: `Route not found: ${req.method} ${req.originalUrl}` });
});

// Central error handler
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid JSON' });
  if (err.type === 'entity.too.large') return res.status(413).json({ message: 'Request is too large' });

  const status = err.status || 500;
  console.error(err);
  // Never show internal error text (database messages, stack details) to the outside
  const message = status >= 500 ? 'Server error' : err.message;
  res.status(status).json({ message });
});

module.exports = app;
