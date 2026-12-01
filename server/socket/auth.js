const jwt = require('jsonwebtoken');
const User = require('../models/User');

// Socket.io middleware: the client must send its JWT in the handshake:
//   io(url, { auth: { token } })
module.exports = async (socket, next) => {
  try {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (!token) return next(new Error('Authentication error: no token'));

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    if (!user) return next(new Error('Authentication error: user not found'));

    // Available in every handler as socket.user
    socket.user = { id: user._id.toString(), name: user.name, email: user.email };
    next();
  } catch (err) {
    next(new Error('Authentication error: invalid or expired token'));
  }
};
