const Meeting = require('../models/Meeting');

// History must never break a call, so failures are only logged
const open = new Map(); // socketId -> Promise of the visit's database id
const log = (err) => console.error('history error:', err.message);

const start = (roomId, user) => {
  open.set(
    user.socketId,
    Meeting.create({ user: user.userId, roomId, hosted: user.isHost })
      .then((m) => m._id)
      .catch(log)
  );
};

const finish = (socketId) => {
  const visit = open.get(socketId);
  if (!visit) return;
  open.delete(socketId);
  const leftAt = new Date();
  visit.then((id) => id && Meeting.updateOne({ _id: id }, { leftAt })).catch(log);
};

module.exports = { start, finish };
