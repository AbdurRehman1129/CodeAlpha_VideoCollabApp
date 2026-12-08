// Small input checks for the REST API (Phase 31). Everything from the network is untrusted:
// besides the length limits, the important part is checking the TYPE. A JSON body such as
// { "email": { "$gt": "" } } must never reach a database query as an object.

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

const isString = (value) => typeof value === 'string';

// bcrypt only looks at the first 72 BYTES of a password
const MAX_PASSWORD_BYTES = 72;
const passwordTooLong = (password) => Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES;

// -> { ok: true, value: 'a@b.com' } or { ok: false, message }
function checkEmail(input) {
  if (!isString(input)) return { ok: false, message: 'Please enter a valid email address' };
  const value = input.trim().toLowerCase();
  if (value.length > 254 || !EMAIL_PATTERN.test(value)) {
    return { ok: false, message: 'Please enter a valid email address' };
  }
  return { ok: true, value };
}

function checkName(input) {
  if (!isString(input)) return { ok: false, message: 'Name is required' };
  const value = input.trim().replace(/\s+/g, ' ');
  if (value.length < 1) return { ok: false, message: 'Name is required' };
  if (value.length > 50) return { ok: false, message: 'Name must be 50 characters or fewer' };
  if (CONTROL_CHARS.test(value)) return { ok: false, message: 'Name contains invalid characters' };
  return { ok: true, value };
}

function checkNewPassword(input) {
  if (!isString(input)) return { ok: false, message: 'Password is required' };
  if (input.length < 6) return { ok: false, message: 'Password must be at least 6 characters' };
  if (passwordTooLong(input)) {
    return { ok: false, message: `Password is too long (max ${MAX_PASSWORD_BYTES} bytes)` };
  }
  return { ok: true, value: input };
}

module.exports = { isString, checkEmail, checkName, checkNewPassword, passwordTooLong };
