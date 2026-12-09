// Whiteboard networking helpers (Phase 25). Pure logic, no React and no socket here.

export const SEND_INTERVAL_MS = 16; // about 60 messages per second at most
const MAX_POINTS_PER_MESSAGE = 100; // the server accepts at most this many
const MAX_POINTS_PER_STROKE = 20000;
export const MAX_STROKES = 3000; // oldest strokes are dropped beyond this (memory)

const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const clamp01 = (n) => Math.min(1, Math.max(0, n));

// Sends the stroke I am drawing to the others in small pieces.
// Several points that appear within 16 ms travel in ONE message (throttling), and the last
// message of a stroke carries done: true.
export class StrokeSender {
  constructor(send) {
    this.send = send; // send({ strokeId, color, size, points, done })
    this.stroke = null;
    this.sentCount = 0;
    this.timer = null;
  }

  begin(stroke) {
    this.end(); // finish the previous stroke first
    this.stroke = stroke;
    this.sentCount = 0;
    this.schedule();
  }

  // A point was added to the stroke: send it soon
  touch() {
    if (this.stroke) this.schedule();
  }

  schedule() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush(false);
    }, SEND_INTERVAL_MS);
  }

  flush(done) {
    const stroke = this.stroke;
    if (!stroke) return;
    const total = stroke.points.length;
    // Normally one message; several only if a lot of points piled up
    do {
      const next = Math.min(total, this.sentCount + MAX_POINTS_PER_MESSAGE);
      const points = stroke.points.slice(this.sentCount, next);
      const last = next >= total;
      if (points.length > 0 || (done && last)) {
        this.send({
          strokeId: stroke.id,
          color: stroke.color,
          size: stroke.size,
          points,
          done: done && last,
        });
      }
      this.sentCount = next;
    } while (this.sentCount < total);
  }

  // The finger was lifted: send what is left, marked as finished
  end() {
    if (!this.stroke) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.flush(true);
    this.stroke = null;
  }

  destroy() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.stroke = null;
  }
}

// The list of strokes on the board, local and remote
// ignored: keys of other people's strokes that were still being drawn when the board was
// cleared. Their remaining pieces keep arriving for a moment and must not bring them back.
export const createStore = () => ({ strokes: [], remote: new Map(), ignored: new Set() });

// Wipe the board (I cleared it, or somebody else did)
export function clearStore(store) {
  store.remote.forEach((stroke, key) => {
    if (!stroke.done) store.ignored.add(key);
  });
  store.strokes.length = 0;
  store.remote.clear();
}

// Somebody took back one of their strokes (undo). Returns true if it was on my board.
export function removeRemoteStroke(store, socketId, strokeId) {
  const key = `${socketId}:${strokeId}`;
  const stroke = store.remote.get(key);
  if (!stroke) return false;
  store.remote.delete(key);
  const index = store.strokes.indexOf(stroke);
  if (index >= 0) store.strokes.splice(index, 1);
  return true;
}

// Keep memory bounded: drop the oldest strokes
export function trimStore(store) {
  while (store.strokes.length > MAX_STROKES) {
    const removed = store.strokes.shift();
    if (removed.key) store.remote.delete(removed.key);
  }
}

// A 'draw' message from someone else arrived. Find (or create) the stroke it belongs to and
// return the NEW points to draw. The caller adds them to stroke.points one by one and draws.
// Returns null for messages that make no sense.
export function applyDraw(store, msg) {
  if (!msg || typeof msg.socketId !== 'string' || typeof msg.strokeId !== 'string') return null;
  if (typeof msg.color !== 'string' || !COLOR_PATTERN.test(msg.color)) return null;
  if (typeof msg.size !== 'number' || !Number.isFinite(msg.size)) return null;
  if (!Array.isArray(msg.points)) return null;

  const key = `${msg.socketId}:${msg.strokeId}`;
  if (store.ignored.has(key)) {
    // a stroke that was cut off by "clear": drop its remaining pieces
    if (msg.done === true) store.ignored.delete(key);
    return null;
  }
  let stroke = store.remote.get(key);
  if (!stroke) {
    stroke = {
      id: key,
      key,
      color: msg.color,
      size: Math.min(100, Math.max(1, msg.size)),
      points: [],
      done: false,
    };
    store.remote.set(key, stroke);
    store.strokes.push(stroke);
    trimStore(store);
  }
  if (stroke.done) return null; // a finished stroke does not grow

  const room = Math.max(0, MAX_POINTS_PER_STROKE - stroke.points.length);
  const points = [];
  for (const p of msg.points.slice(0, Math.min(room, MAX_POINTS_PER_MESSAGE))) {
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      points.push({ x: clamp01(p.x), y: clamp01(p.y) });
    }
  }
  return { stroke, points, done: msg.done === true };
}

// Phase 27: the server sent the drawing that existed before I joined (or re-joined).
//   msg = { reset: boolean, strokes: [{ socketId, strokeId, color, size, points, done }] }
// reset: true replaces everything on my board (the first message of every history; it also
// repairs a board that went out of date while my connection was down). The strokes are
// stored exactly like live 'draw' messages, so pieces that arrive afterwards continue them.
// The caller repaints the board afterwards. Returns the number of strokes applied.
export function applyHistory(store, msg) {
  if (!msg || !Array.isArray(msg.strokes)) return 0;
  if (msg.reset === true) {
    store.strokes.length = 0;
    store.remote.clear();
    store.ignored.clear();
  }

  let applied = 0;
  for (const s of msg.strokes.slice(0, MAX_STROKES)) {
    if (!s || !Array.isArray(s.points) || s.points.length === 0) continue;
    // applyDraw accepts at most 100 points per call, so replay the stroke in pieces
    for (let from = 0; from < s.points.length; from += MAX_POINTS_PER_MESSAGE) {
      const to = Math.min(s.points.length, from + MAX_POINTS_PER_MESSAGE);
      const result = applyDraw(store, {
        socketId: s.socketId,
        strokeId: s.strokeId,
        color: s.color,
        size: s.size,
        points: s.points.slice(from, to),
        done: s.done === true && to >= s.points.length,
      });
      if (!result) break;
      result.points.forEach((point) => result.stroke.points.push(point));
      if (result.done) result.stroke.done = true;
    }
    applied += 1;
  }
  return applied;
}
