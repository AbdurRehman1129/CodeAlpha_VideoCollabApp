const mongoose = require('mongoose');

const roomSchema = new mongoose.Schema(
  {
    // Short shareable ID like "abc-defg-hij"
    roomId: { type: String, required: true, unique: true, lowercase: true, trim: true },
    host: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

// Housekeeping: MongoDB deletes a room document 7 days after it was created
roomSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 7 });

module.exports = mongoose.model('Room', roomSchema);
