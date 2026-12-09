const mongoose = require('mongoose');

const roomSchema = new mongoose.Schema(
  {
    // Short shareable ID like "abc-defg-hij"
    roomId: { type: String, required: true, unique: true, lowercase: true, trim: true },
    host: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

    // People the host let in. They can come back (refresh, dropped connection, server restart)
    // without asking again. The host never needs to be listed.
    admitted: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],

    // People the host removed. They must ask again, even when the waiting room is switched off.
    removed: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],

    // Chosen when the room is created. durationMinutes 0 = no limit; endsAt is set at first join
    maxUsers: { type: Number, min: 2, max: 10, default: 5 },
    durationMinutes: { type: Number, default: 0 },
    startedAt: Date,
    endsAt: Date,

    // ---- Room lifecycle (see services/roomLifecycle.js) ----
    // Has anybody ever been inside? Decides how long an empty room is kept:
    //   never used  -> ROOM_UNUSED_TTL_MINUTES (the invite link was made but nobody came yet)
    //   used before -> ROOM_EMPTY_GRACE_SECONDS (a refresh / dropped connection can come back)
    joinedOnce: { type: Boolean, default: false },
    // When the room became empty. Missing while at least one person is inside.
    // Empty rooms older than the limits above are deleted by the sweeper.
    emptySince: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

// Index for the sweeper query
roomSchema.index({ emptySince: 1 });

// NOTE: the old 7-day TTL index on createdAt was removed on purpose. Rooms now disappear when
// the meeting is over, not after a fixed time. A database that already has that old index
// keeps it as a harmless 7-day safety net.

module.exports = mongoose.model('Room', roomSchema);
