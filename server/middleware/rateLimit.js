const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

// Rate limits for the REST API (Phase 31). Counters live in server memory (one server).
// Too many requests -> HTTP 429 with a JSON message and a Retry-After header.
//
// Behind a proxy (Render, Railway ...) set TRUST_PROXY=1 in the environment, otherwise every
// visitor looks like the same IP address (see server.js).

const minutes = (n) => n * 60 * 1000;
const number = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback);

const make = (options) =>
  rateLimit({
    standardHeaders: 'draft-7', // RateLimit-* headers so clients can see the limit
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).json({ message: options.message || 'Too many requests, please try again later' }),
    ...options,
  });

const bodyEmail = (req) =>
  req.body && typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : '';

// Wrong passwords: AUTH_RATE_LIMIT_MAX failed tries (default 10) per 15 minutes for the same
// IP + email. Successful logins are not counted. Keyed by email too, so one person's typos
// do not lock out other people behind the same router.
const loginLimiter = make({
  windowMs: minutes(number(process.env.AUTH_RATE_LIMIT_WINDOW_MIN, 15)),
  limit: number(process.env.AUTH_RATE_LIMIT_MAX, 10),
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${bodyEmail(req)}`,
  message: 'Too many failed login attempts. Please wait 15 minutes and try again.',
});

// Whatever the email: one IP cannot try endless different accounts
const loginIpLimiter = make({
  windowMs: minutes(15),
  limit: number(process.env.AUTH_IP_RATE_LIMIT_MAX, 50),
  skipSuccessfulRequests: true,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  message: 'Too many failed login attempts. Please wait 15 minutes and try again.',
});

// Creating accounts: 10 per hour per IP
const registerLimiter = make({
  windowMs: minutes(60),
  limit: number(process.env.REGISTER_RATE_LIMIT_MAX, 10),
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  message: 'Too many accounts created from this network. Please try again later.',
});

// Creating rooms: 30 per hour per IP
const roomCreateLimiter = make({
  windowMs: minutes(60),
  limit: 30,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  message: 'You created too many rooms. Please try again later.',
});

// Everything else under /api (a safety net against scripts hammering the server)
const apiLimiter = make({
  windowMs: minutes(15),
  limit: 1000,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
});

module.exports = { loginLimiter, loginIpLimiter, registerLimiter, roomCreateLimiter, apiLimiter };
