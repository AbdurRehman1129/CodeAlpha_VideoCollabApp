const mongoose = require('mongoose');

// One visit of one person to one room. Kept after the room itself is deleted.
const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  roomId: { type: String, required: true },
  hosted: { type: Boolean, default: false },
  joinedAt: { type: Date, default: Date.now },
  leftAt: Date,
});

module.exports = mongoose.model('Meeting', schema);
