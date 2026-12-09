const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

// bcrypt cost (work factor). 12 is a good value today; never below 10. Hashes made with a
// lower cost earlier still work, they are just compared with their own cost.
const BCRYPT_ROUNDS = Math.min(14, Math.max(10, Number(process.env.BCRYPT_ROUNDS) || 12));

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 50 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: { type: String, required: true, minlength: 6, maxlength: 72, select: false },
    avatar: { type: String, default: '' }, // data URL of a ~256px picture
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
  },
  { timestamps: true }
);

// Hash the password before saving
userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, BCRYPT_ROUNDS);
  next();
});

userSchema.methods.comparePassword = function (plainPassword) {
  return bcrypt.compare(plainPassword, this.password);
};

const User = mongoose.model('User', userSchema);
User.BCRYPT_ROUNDS = BCRYPT_ROUNDS;
module.exports = User;
