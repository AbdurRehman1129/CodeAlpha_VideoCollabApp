// Whiteboard stroke history per room, kept in server memory (Phase 27).
// A person who joins after others have drawn receives this history, so they see the
// same board. The history is removed when the board is cleared or the room becomes empty.
//
// boards: roomId -> {
//   strokes: [{ socketId, strokeId, color, size, points, done }],   (oldest first)
//   byKey:   Map("socketId:strokeId" -> stroke),
//   ignored: Set of keys of strokes that were still being drawn when the board was cleared
//   totalPoints: number
// }

const MAX_STROKES_PER_ROOM = 3000; // same limit as the client
const MAX_POINTS_PER_STROKE = 20000; // same limit as the client
const MAX_POINTS_PER_ROOM = 100000; // memory guard: the oldest strokes are dropped beyond this
const BATCH_POINTS = 4000; // the history is sent in messages of about this many points
const PRECISION = 100000; // stored points are rounded to 5 decimals (smaller messages)

const boards = new Map();

// ---------- Drawing turn (who may draw right now) ----------
// Like a professional meeting app, only ONE person draws at a time; everybody else watches
// (they can still zoom and move their own view). The server decides, so a modified client
// cannot draw or clear while somebody else has the board.
//
// controls: roomId -> { ownerSocketId, ownerName, ownerIsHost, lastActivity, participantsCanDraw }
const IDLE_MS = 90 * 1000; // a turn with no drawing for this long is released automatically
const controls = new Map();
let notifier = () => {};
const setNotifier = (fn) => {
  notifier = fn;
};

const getControlRaw = (roomId) => {
  let c = controls.get(roomId);
  if (!c) {
    c = { ownerSocketId: null, ownerName: '', ownerIsHost: false, lastActivity: 0, participantsCanDraw: true };
    controls.set(roomId, c);
  }
  return c;
};

// What clients are told
const getControl = (roomId) => {
  const c = controls.get(roomId) || getControlRaw(roomId);
  return { ownerSocketId: c.ownerSocketId, ownerName: c.ownerName, participantsCanDraw: c.participantsCanDraw };
};

const isOwner = (roomId, socketId) => {
  const c = controls.get(roomId);
  return !!c && c.ownerSocketId !== null && c.ownerSocketId === socketId;
};

const touch = (roomId, socketId) => {
  const c = controls.get(roomId);
  if (c && c.ownerSocketId === socketId) c.lastActivity = Date.now();
};

// user = { socketId, name, isHost }. A host may take the board from somebody (force).
// -> { ok: true, previous } | { ok: false, message }
function claim(roomId, user, { force = false } = {}) {
  const c = getControlRaw(roomId);
  if (!user.isHost && !c.participantsCanDraw) {
    return { ok: false, message: 'The host has turned drawing off for participants' };
  }
  if (c.ownerSocketId === user.socketId) {
    c.lastActivity = Date.now();
    return { ok: true, previous: null };
  }
  if (c.ownerSocketId !== null && !(force && user.isHost)) {
    return { ok: false, message: `${c.ownerName || 'Someone'} is drawing right now` };
  }
  const previous = c.ownerSocketId !== null ? { socketId: c.ownerSocketId, name: c.ownerName } : null;
  if (previous) finishStrokesOf(roomId, previous.socketId);
  c.ownerSocketId = user.socketId;
  c.ownerName = user.name;
  c.ownerIsHost = !!user.isHost;
  c.lastActivity = Date.now();
  return { ok: true, previous };
}

// The owner gives the board back, or (force) the host takes the turn away.
// -> the person who lost the turn, or null if nothing changed
function release(roomId, socketId, { force = false } = {}) {
  const c = controls.get(roomId);
  if (!c || c.ownerSocketId === null) return null;
  if (!force && c.ownerSocketId !== socketId) return null;
  const was = { socketId: c.ownerSocketId, name: c.ownerName };
  finishStrokesOf(roomId, was.socketId);
  c.ownerSocketId = null;
  c.ownerName = '';
  c.ownerIsHost = false;
  return was;
}

// Host setting. Returns the person who lost the turn because of it, if any.
function setParticipantsCanDraw(roomId, value) {
  const c = getControlRaw(roomId);
  c.participantsCanDraw = value === true;
  if (!c.participantsCanDraw && c.ownerSocketId !== null && !c.ownerIsHost) {
    return release(roomId, null, { force: true });
  }
  return null;
}

// Turns that were not used for IDLE_MS: released. -> [{ roomId, socketId, name }]
function expireIdle(now = Date.now(), idleMs = IDLE_MS) {
  const expired = [];
  controls.forEach((c, roomId) => {
    if (c.ownerSocketId !== null && now - c.lastActivity >= idleMs) {
      const was = release(roomId, null, { force: true });
      if (was) expired.push({ roomId, ...was });
    }
  });
  return expired;
}

// Strokes of somebody whose turn ended (or who left) are finished
function finishStrokesOf(roomId, socketId) {
  const board = boards.get(roomId);
  if (!board) return;
  board.strokes.forEach((stroke) => {
    if (stroke.socketId === socketId) stroke.done = true;
  });
}

const getBoard = (roomId) => {
  let board = boards.get(roomId);
  if (!board) {
    board = { strokes: [], byKey: new Map(), ignored: new Set(), totalPoints: 0 };
    boards.set(roomId, board);
  }
  return board;
};

const keyOf = (socketId, strokeId) => `${socketId}:${strokeId}`;
const round = (n) => Math.round(n * PRECISION) / PRECISION;

const dropOldest = (board) => {
  while (
    board.strokes.length > 0 &&
    (board.strokes.length > MAX_STROKES_PER_ROOM || board.totalPoints > MAX_POINTS_PER_ROOM)
  ) {
    const old = board.strokes.shift();
    board.byKey.delete(keyOf(old.socketId, old.strokeId));
    board.totalPoints -= old.points.length;
  }
};

// Store a piece of a stroke. The draw handler has already validated and cleaned the data.
function addPiece(roomId, socketId, { strokeId, color, size, points, done }) {
  const key = keyOf(socketId, strokeId);
  let board = boards.get(roomId);

  // A stroke that was cut off by "clear": its remaining pieces must not bring it back
  if (board && board.ignored.has(key)) {
    if (done === true) board.ignored.delete(key);
    return;
  }

  let stroke = board && board.byKey.get(key);
  if (!stroke) {
    if (points.length === 0) return; // nothing to keep
    board = getBoard(roomId);
    stroke = { socketId, strokeId, color, size, points: [], done: false };
    board.byKey.set(key, stroke);
    board.strokes.push(stroke);
  }
  if (stroke.done) return; // a finished stroke does not grow

  const room = Math.max(0, MAX_POINTS_PER_STROKE - stroke.points.length);
  const take = points.slice(0, room);
  for (const p of take) stroke.points.push({ x: round(p.x), y: round(p.y) });
  board.totalPoints += take.length;
  if (done === true) stroke.done = true;
  dropOldest(board);
}

// Undo: the person who drew a (finished) stroke takes it back. -> true if it was removed
function removeStroke(roomId, socketId, strokeId) {
  const board = boards.get(roomId);
  if (!board) return false;
  const key = keyOf(socketId, strokeId);
  const stroke = board.byKey.get(key);
  if (!stroke || !stroke.done) return false;
  board.byKey.delete(key);
  const index = board.strokes.lastIndexOf(stroke);
  if (index >= 0) board.strokes.splice(index, 1);
  board.totalPoints -= stroke.points.length;
  return true;
}

// "Clear" pressed: forget everything. Strokes still being drawn right now are remembered
// in `ignored`, so their last pieces do not draw half a stroke on the empty board.
function clear(roomId) {
  const board = boards.get(roomId);
  if (!board) return;
  board.byKey.forEach((stroke, key) => {
    if (!stroke.done) board.ignored.add(key);
  });
  board.strokes.length = 0;
  board.byKey.clear();
  board.totalPoints = 0;
}

// Somebody left (closed the tab, lost the connection): their unfinished strokes are over
function userLeft(roomId, socketId) {
  // Their drawing turn ends; the others are told so the board does not stay locked
  if (release(roomId, socketId)) notifier(roomId, { message: '' });
  const board = boards.get(roomId);
  if (!board) return;
  const prefix = `${socketId}:`;
  board.strokes.forEach((stroke) => {
    if (stroke.socketId === socketId) stroke.done = true;
  });
  board.ignored.forEach((key) => {
    if (key.startsWith(prefix)) board.ignored.delete(key);
  });
}

// The last person left: the board is gone
function dropRoom(roomId) {
  boards.delete(roomId);
  controls.delete(roomId);
}

// The history as a list of messages for a new joiner:
//   [{ reset: true, strokes: [...] }, { reset: false, strokes: [...] }, ...]
// The first message always exists (even for an empty board) and has reset: true, so the
// client replaces whatever it had. Strokes have the same shape as a 'draw' message; a long
// stroke can be split over messages (done is only true on its last piece).
function getHistoryBatches(roomId) {
  const board = boards.get(roomId);
  const batches = [{ reset: true, strokes: [] }];
  if (!board) return batches;

  let current = batches[0];
  let used = 0;
  for (const stroke of board.strokes) {
    let from = 0;
    while (from < stroke.points.length) {
      if (used >= BATCH_POINTS) {
        current = { reset: false, strokes: [] };
        batches.push(current);
        used = 0;
      }
      const to = Math.min(stroke.points.length, from + (BATCH_POINTS - used));
      current.strokes.push({
        socketId: stroke.socketId,
        strokeId: stroke.strokeId,
        color: stroke.color,
        size: stroke.size,
        points: stroke.points.slice(from, to),
        done: stroke.done && to >= stroke.points.length,
      });
      used += to - from;
      from = to;
    }
  }
  return batches;
}

// For tests and debugging
const stats = (roomId) => {
  const board = boards.get(roomId);
  return board
    ? { strokes: board.strokes.length, points: board.totalPoints, ignored: board.ignored.size }
    : null;
};

module.exports = {
  addPiece,
  clear,
  removeStroke,
  userLeft,
  dropRoom,
  getHistoryBatches,
  stats,
  getControl,
  isOwner,
  touch,
  claim,
  release,
  setParticipantsCanDraw,
  expireIdle,
  setNotifier,
  IDLE_MS,
};
