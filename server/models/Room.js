const mongoose = require('mongoose');

const roomSchema = new mongoose.Schema(
  {
    // Short shareable ID like "abc-defg-hij"
    roomId: { type: String, required: true, unique: true, lowercase: true, trim: true },
    host: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Room', roomSchema);
