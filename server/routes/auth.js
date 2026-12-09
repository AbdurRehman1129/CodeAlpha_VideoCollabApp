const express = require('express');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const bcrypt = require('bcryptjs');
const { protect } = require('../middleware/auth');
const { loginLimiter, loginIpLimiter, registerLimiter } = require('../middleware/rateLimit');
const { checkEmail, checkName, checkNewPassword, isString, passwordTooLong } = require('../utils/validate');

const router = express.Router();

const signToken = (id) =>
  jwt.sign({ id }, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });

// A hash to compare against when the email does not exist, so a login for an unknown email
// takes as long as one with a wrong password (no way to find out which emails are registered
// by measuring the response time).
let dummyHash = null;
const getDummyHash = () => {
  if (!dummyHash) dummyHash = bcrypt.hashSync('not-a-real-password', User.BCRYPT_ROUNDS);
  return dummyHash;
};

const userResponse = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  role: user.role,
  avatar: user.avatar,
});

// POST /api/auth/register
router.post('/register', registerLimiter, async (req, res, next) => {
  try {
    const body = req.body || {};
    const name = checkName(body.name);
    const email = checkEmail(body.email);
    const password = checkNewPassword(body.password);
    const problem = [name, email, password].find((check) => !check.ok);
    if (problem) return res.status(400).json({ message: problem.message });

    const exists = await User.findOne({ email: email.value });
    if (exists) {
      return res.status(409).json({ message: 'Email already registered' });
    }

    const user = await User.create({ name: name.value, email: email.value, password: password.value });
    res.status(201).json({ token: signToken(user._id), user: userResponse(user) });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/login   (failed attempts are rate limited: see middleware/rateLimit.js)
router.post('/login', loginIpLimiter, loginLimiter, async (req, res, next) => {
  try {
    const body = req.body || {};
    if (!isString(body.email) || !isString(body.password) || !body.email || !body.password) {
      return res.status(400).json({ message: 'Email and password are required' });
    }
    const email = checkEmail(body.email);
    if (!email.ok || passwordTooLong(body.password)) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    const user = await User.findOne({ email: email.value }).select('+password');
    let passwordOk = false;
    if (user) passwordOk = await user.comparePassword(body.password);
    else await bcrypt.compare(body.password, getDummyHash()); // same time as a real check
    if (!user || !passwordOk) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    res.json({ token: signToken(user._id), user: userResponse(user) });
  } catch (err) {
    next(err);
  }
});

// GET /api/auth/me  (protected)
router.get('/me', protect, (req, res) => {
  res.json({ user: userResponse(req.user) });
});

module.exports = router;
