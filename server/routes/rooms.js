const express = require('express');
const crypto = require('crypto');
const Room = require('../models/Room');
const { protect } = require('../middleware/auth');
const { roomCreateLimiter } = require('../middleware/rateLimit');

const router = express.Router();

const ROOM_GONE = 'This meeting has ended or the room ID is not valid';

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const randomLetters = (n) =>
  Array.from({ length: n }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');

// Format: abc-defg-hij
const generateRoomId = () => `${randomLetters(3)}-${randomLetters(4)}-${randomLetters(3)}`;
const ROOM_ID_REGEX = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;

const roomResponse = (room) => ({
  roomId: room.roomId,
  host: room.host && room.host.name ? { id: room.host._id, name: room.host.name } : room.host,
  createdAt: room.createdAt,
});

// POST /api/rooms  -> create a room (logged-in users)
router.post('/', protect, roomCreateLimiter, async (req, res, next) => {
  try {
    const { maxUsers = 5, durationMinutes = 0 } = req.body || {};
    if (!Number.isInteger(maxUsers) || maxUsers < 2 || maxUsers > 10 ||
      !Number.isInteger(durationMinutes) || durationMinutes < 0 || durationMinutes > 1440) {
      return res.status(400).json({ message: 'Invalid room settings' });
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const room = await Room.create({ roomId: generateRoomId(), host: req.user._id, maxUsers, durationMinutes });
        return res.status(201).json({ room: roomResponse(room) });
      } catch (err) {
        if (err.code !== 11000) throw err; // only retry on duplicate roomId
      }
    }
    res.status(500).json({ message: 'Could not generate a room ID, please try again' });
  } catch (err) {
    next(err);
  }
});

// GET /api/rooms/:roomId  -> check that a room exists
router.get('/:roomId', protect, async (req, res, next) => {
  try {
    const roomId = req.params.roomId.toLowerCase().trim();
    if (!ROOM_ID_REGEX.test(roomId)) {
      return res.status(404).json({ message: ROOM_GONE });
    }
    const room = await Room.findOne({ roomId }).populate('host', 'name');
    if (!room) {
      return res.status(404).json({ message: ROOM_GONE });
    }
    res.json({ room: roomResponse(room) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
