const express = require('express');
const { protect } = require('../middleware/auth');
const { getIceServers } = require('../config/ice');

const router = express.Router();

// GET /api/ice-servers  -> { iceServers: [...], turn: boolean }
// Logged-in users only: TURN bandwidth costs money, so strangers must not get credentials.
router.get('/', protect, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await getIceServers());
  } catch (err) {
    next(err);
  }
});

module.exports = router;
