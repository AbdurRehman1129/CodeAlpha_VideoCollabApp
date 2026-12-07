// In-memory state of who is in which room.
// rooms: roomId -> Map(socketId -> { socketId, userId, name })
// This lives only in server memory (fine for this project: one server instance).

const whiteboard = require('./whiteboardState');

const MAX_USERS_PER_ROOM = 5; // mesh WebRTC works well up to about 4-5 people

const rooms = new Map();

const getUsers = (roomId) => {
  const room = rooms.get(roomId);
  return room ? Array.from(room.values()) : [];
};

const getUserCount = (roomId) => (rooms.has(roomId) ? rooms.get(roomId).size : 0);

const isFull = (roomId) => getUserCount(roomId) >= MAX_USERS_PER_ROOM;

const isInRoom = (roomId, socketId) => !!(rooms.get(roomId) && rooms.get(roomId).has(socketId));

const addUser = (roomId, user) => {
  if (!rooms.has(roomId)) rooms.set(roomId, new Map());
  rooms.get(roomId).set(user.socketId, user);
};

// Change fields of a user already in the room (e.g. micOn / cameraOn)
const updateUser = (roomId, socketId, patch) => {
  const room = rooms.get(roomId);
  const user = room && room.get(socketId);
  if (!user) return null;
  Object.assign(user, patch);
  return user;
};

// Returns the removed user (or null). Deletes the room entry when it becomes empty.
const removeUser = (roomId, socketId) => {
  const room = rooms.get(roomId);
  if (!room) return null;
  const user = room.get(socketId) || null;
  room.delete(socketId);
  whiteboard.userLeft(roomId, socketId); // Phase 27: their unfinished strokes are over
  if (room.size === 0) {
    rooms.delete(roomId);
    whiteboard.dropRoom(roomId); // Phase 27: an empty room forgets its drawing
  }
  return user;
};

module.exports = {
  MAX_USERS_PER_ROOM,
  getUsers,
  getUserCount,
  isFull,
  isInRoom,
  addUser,
  updateUser,
  removeUser,
};
