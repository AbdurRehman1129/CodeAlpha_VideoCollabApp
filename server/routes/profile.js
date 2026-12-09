const express = require('express');
const User = require('../models/User');
const Room = require('../models/Room');
const Meeting = require('../models/Meeting');
const { protect } = require('../middleware/auth');
const { loginIpLimiter } = require('../middleware/rateLimit');
const { checkEmail, checkName, checkNewPassword, isString, passwordTooLong } = require('../utils/validate');

const router = express.Router();
const AVATAR = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

const view = (u) => ({ id: u._id, name: u.name, email: u.email, role: u.role, avatar: u.avatar });
const fail = (res, message, code = 400) => res.status(code).json({ message });
const route = (fn) => (req, res, next) => fn(req, res).catch(next);

// Sensitive changes need the current password
const withPassword = async (req, res, next) => {
  try {
    const given = req.body && req.body.currentPassword;
    const user = await User.findById(req.user._id).select('+password');
    if (!isString(given) || passwordTooLong(given) || !(await user.comparePassword(given))) {
      return fail(res, 'Current password is wrong');
    }
    req.account = user;
    next();
  } catch (err) {
    next(err);
  }
};

// One row per meeting: leaving and joining again adds to the same row
router.get('/history', protect, route(async (req, res) => {
  const visits = await Meeting.find({ user: req.user._id }).sort({ joinedAt: -1 }).limit(300).lean();
  const rows = new Map();
  for (const v of visits) {
    const row = rows.get(v.roomId) || { id: v.roomId, roomId: v.roomId, hosted: false, durationSec: null };
    row.hosted = row.hosted || v.hosted;
    row.joinedAt = v.joinedAt; // newest first, so the last one seen is the first join
    if (v.leftAt) row.durationSec = (row.durationSec || 0) + Math.max(0, Math.round((v.leftAt - v.joinedAt) / 1000));
    rows.set(v.roomId, row);
  }
  const meetings = [...rows.values()].slice(0, 50);
  const live = await Room.find({ roomId: { $in: meetings.map((m) => m.roomId) } }).distinct('roomId');
  res.json({ meetings: meetings.map((m) => ({ ...m, active: live.includes(m.roomId) })) });
}));

router.patch('/name', protect, route(async (req, res) => {
  const name = checkName(req.body.name);
  if (!name.ok) return fail(res, name.message);
  req.user.name = name.value;
  await req.user.save();
  res.json({ user: view(req.user) });
}));

router.put('/avatar', protect, route(async (req, res) => {
  const { avatar } = req.body; // '' removes the picture
  if (!isString(avatar) || avatar.length > 90000 || (avatar && !AVATAR.test(avatar))) {
    return fail(res, 'Invalid picture');
  }
  req.user.avatar = avatar;
  await req.user.save();
  res.json({ user: view(req.user) });
}));

router.patch('/email', loginIpLimiter, protect, withPassword, route(async (req, res) => {
  const email = checkEmail(req.body.email);
  if (!email.ok) return fail(res, email.message);
  if (await User.exists({ email: email.value, _id: { $ne: req.account._id } })) {
    return fail(res, 'Email already registered', 409);
  }
  req.account.email = email.value;
  await req.account.save();
  res.json({ user: view(req.account) });
}));

router.patch('/password', loginIpLimiter, protect, withPassword, route(async (req, res) => {
  const password = checkNewPassword(req.body.password);
  if (!password.ok) return fail(res, password.message);
  if (await req.account.comparePassword(password.value)) {
    return fail(res, 'New password must be different from the current one');
  }
  req.account.password = password.value;
  await req.account.save();
  res.json({ user: view(req.account) });
}));

router.delete('/', loginIpLimiter, protect, withPassword, route(async (req, res) => {
  const id = req.account._id;
  await Room.deleteMany({ host: id });
  await Room.updateMany({}, { $pull: { admitted: id, removed: id } });
  await Meeting.deleteMany({ user: id });
  await req.account.deleteOne();
  res.json({ ok: true });
}));

module.exports = router;
