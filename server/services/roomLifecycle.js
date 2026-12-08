const Room = require('../models/Room');
const state = require('../socket/roomState');

// A room (and its ID) lives only as long as the meeting:
//   * created but nobody joined      -> deleted after ROOM_UNUSED_TTL_MINUTES (default 120)
//   * last person left               -> deleted after ROOM_EMPTY_GRACE_SECONDS (default 120).
//                                       The grace time lets someone refresh the page or lose
//                                       their connection for a moment and come straight back.
//   * host presses "End for everyone" -> deleted immediately
// Joining always works through markActive(), which is atomic with the sweeper's delete: a
// room is either still there (and marked active) or already gone, never half-deleted.

const num = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const config = () => ({
  graceMs: num(process.env.ROOM_EMPTY_GRACE_SECONDS, 120) * 1000,
  unusedMs: num(process.env.ROOM_UNUSED_TTL_MINUTES, 120) * 60 * 1000,
  sweepMs: num(process.env.ROOM_SWEEP_SECONDS, 30) * 1000,
});

// Called when somebody joins: the room is in use, so it must not be swept.
// Returns the room, or null when it does not exist (never created, expired or ended).
const markActive = (roomId) =>
  Room.findOneAndUpdate(
    { roomId },
    { $set: { joinedOnce: true }, $unset: { emptySince: 1 } },
    { new: true }
  );

// Called when the last person left (or a join failed and left the room empty)
const markEmpty = async (roomId) => {
  if (state.getUserCount(roomId) > 0) return;
  try {
    await Room.updateOne({ roomId, emptySince: { $exists: false } }, { $set: { emptySince: new Date() } });
  } catch (err) {
    console.error('markEmpty error:', err.message);
  }
};

// Delete rooms that are empty for longer than their limit. Returns how many were deleted.
const sweepOnce = async () => {
  const { graceMs, unusedMs } = config();
  const now = Date.now();

  // Safety net: a room somebody is inside right now is never deleted, whatever the database
  // says (covers a rare ordering race between a leave and a quick rejoin).
  const live = state.getRoomIds();
  if (live.length > 0) {
    await Room.updateMany({ roomId: { $in: live }, emptySince: { $exists: true } }, { $unset: { emptySince: 1 } });
  }

  const used = await Room.deleteMany({
    roomId: { $nin: live },
    joinedOnce: true,
    emptySince: { $lte: new Date(now - graceMs) },
  });
  const unused = await Room.deleteMany({
    roomId: { $nin: live },
    joinedOnce: { $ne: true },
    emptySince: { $lte: new Date(now - unusedMs) },
  });
  const total = (used.deletedCount || 0) + (unused.deletedCount || 0);
  if (total > 0) console.log(`Room cleanup: deleted ${total} finished or unused room(s)`);
  return total;
};

// The server just started, so nobody is inside any room (memory is empty):
//   * rooms that were in use get a fresh grace period, so people whose connection dropped
//     during the restart can reconnect;
//   * old rooms from before this feature (no emptySince) count as empty since their last
//     change, so rooms from days ago are removed on the first sweep.
const recoverAfterStart = async () => {
  const now = new Date();
  await Room.updateMany({ emptySince: { $exists: false }, joinedOnce: true }, { $set: { emptySince: now } });
  await Room.updateMany({ emptySince: { $exists: false } }, [
    { $set: { emptySince: { $ifNull: ['$updatedAt', '$createdAt'] } } },
  ]);
};

let timer = null;
const startSweeper = async () => {
  try {
    await recoverAfterStart();
    await sweepOnce();
  } catch (err) {
    console.error('Room cleanup (startup) error:', err.message);
  }
  if (timer) return;
  timer = setInterval(() => {
    sweepOnce().catch((err) => console.error('Room cleanup error:', err.message));
  }, config().sweepMs);
  timer.unref(); // never keeps the process alive by itself
};

const stopSweeper = () => {
  if (timer) clearInterval(timer);
  timer = null;
};

module.exports = { markActive, markEmpty, sweepOnce, startSweeper, stopSweeper, recoverAfterStart };
