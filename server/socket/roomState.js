// In-memory state of who is in which room.
// rooms: roomId -> Map(socketId -> { socketId, userId, name })
// This lives only in server memory (fine for this project: one server instance).

const whiteboard = require('./whiteboardState');
const history = require('../services/history');

const MAX_USERS_PER_ROOM = 5; // mesh WebRTC works well up to about 4-5 people

const rooms = new Map();

const getUsers = (roomId) => {
  const room = rooms.get(roomId);
  return room ? Array.from(room.values()) : [];
};

const getUser = (roomId, socketId) => {
  const room = rooms.get(roomId);
  return (room && room.get(socketId)) || null;
};

const getUserCount = (roomId) => (rooms.has(roomId) ? rooms.get(roomId).size : 0);

const getRoomIds = () => Array.from(rooms.keys());

const isFull = (roomId) => getUserCount(roomId) >= MAX_USERS_PER_ROOM;

const isInRoom = (roomId, socketId) => !!(rooms.get(roomId) && rooms.get(roomId).has(socketId));

const addUser = (roomId, user) => {
  if (!rooms.has(roomId)) rooms.set(roomId, new Map());
  rooms.get(roomId).set(user.socketId, user);
  history.start(roomId, user);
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
  history.finish(socketId);
  whiteboard.userLeft(roomId, socketId); // Phase 27: their unfinished strokes are over
  if (room.size === 0) {
    rooms.delete(roomId);
    whiteboard.dropRoom(roomId); // Phase 27: an empty room forgets its drawing
  }
  return user;
};

// ---------- waiting room (people who asked to join and are not in yet) ----------
// waiting: roomId -> Map(socketId -> { socketId, userId, name, requestedAt })
const MAX_WAITING_PER_ROOM = 20;
const DENY_COOLDOWN_MS = 60 * 1000; // after a "Deny", the same account must wait a minute
const waiting = new Map();
const denied = new Map(); // `${roomId}:${userId}` -> time until which asking again is refused

const getWaiting = (roomId) => (waiting.has(roomId) ? Array.from(waiting.get(roomId).values()) : []);

const getWaitingUser = (roomId, socketId) => {
  const list = waiting.get(roomId);
  return (list && list.get(socketId)) || null;
};

// One request per account: an older request of the same account is replaced.
// -> { ok: false } when the list is full, otherwise { ok: true, replaced: [older entries] }
const addWaiting = (roomId, entry) => {
  if (!waiting.has(roomId)) waiting.set(roomId, new Map());
  const list = waiting.get(roomId);
  const replaced = [];
  list.forEach((w) => {
    if (w.userId === entry.userId && w.socketId !== entry.socketId) replaced.push(w);
  });
  if (list.size - replaced.length >= MAX_WAITING_PER_ROOM && !list.has(entry.socketId)) {
    return { ok: false, replaced: [] };
  }
  replaced.forEach((w) => list.delete(w.socketId));
  list.set(entry.socketId, entry);
  return { ok: true, replaced };
};

const removeWaiting = (roomId, socketId) => {
  const list = waiting.get(roomId);
  if (!list) return null;
  const entry = list.get(socketId) || null;
  list.delete(socketId);
  if (list.size === 0) waiting.delete(roomId);
  return entry;
};

const clearWaiting = (roomId) => {
  const entries = getWaiting(roomId);
  waiting.delete(roomId);
  return entries;
};

const denyUser = (roomId, userId) => {
  const now = Date.now();
  denied.forEach((until, key) => {
    if (until <= now) denied.delete(key); // forget old entries
  });
  denied.set(`${roomId}:${userId}`, now + DENY_COOLDOWN_MS);
};
const isDenied = (roomId, userId) => (denied.get(`${roomId}:${userId}`) || 0) > Date.now();

// ---------- host locks (mic / camera switched off by the host) ----------
// Kept per account, not per connection, so a refresh does not remove a lock.
const locks = new Map(); // roomId -> Map(userId -> { mic, camera })

const getLocks = (roomId, userId) =>
  (locks.has(roomId) && locks.get(roomId).get(userId)) || { mic: false, camera: false };

const setLocks = (roomId, userId, change) => {
  const next = { ...getLocks(roomId, userId), ...change };
  if (!locks.has(roomId)) locks.set(roomId, new Map());
  locks.get(roomId).set(userId, next);
  return next;
};

const clearLocks = (roomId) => locks.delete(roomId);

module.exports = {
  getLocks,
  setLocks,
  clearLocks,
  getUser,
  getWaiting,
  getWaitingUser,
  addWaiting,
  removeWaiting,
  clearWaiting,
  denyUser,
  isDenied,
  MAX_WAITING_PER_ROOM,
  MAX_USERS_PER_ROOM,
  getUsers,
  getUserCount,
  getRoomIds,
  isFull,
  isInRoom,
  addUser,
  updateUser,
  removeUser,
};
