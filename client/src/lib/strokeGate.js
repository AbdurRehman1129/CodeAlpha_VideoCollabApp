// The "second finger" guard for touch drawing (Phase 26).
//
// Problem: when you zoom with two fingers, the FIRST finger lands a few milliseconds before
// the second one. Without a guard that first finger already started a stroke, so every
// pinch left a dot (and the other people got the dot as well).
//
// Solution: a stroke drawn with a finger stays PENDING for a very short time (GRACE_MS).
// While pending it is neither painted nor sent. Then one of two things happens:
//   - commit():  the finger is still the only one (or was lifted: a tap) -> the stroke becomes
//                real: it is painted and sent to everybody.
//   - discard(): a second finger landed in time -> it was a zoom gesture, forget the stroke.
// Mouse and pen have no second finger, so their strokes are committed immediately.

export const GRACE_MS = 100;

export class StrokeGate {
  constructor({ deferred, onCommit, graceMs = GRACE_MS }) {
    this.onCommit = onCommit;
    this.timer = null;
    this.state = 'pending'; // 'pending' | 'committed' | 'discarded'
    if (deferred) {
      this.timer = setTimeout(() => this.commit(), graceMs);
    } else {
      this.commit();
    }
  }

  get committed() {
    return this.state === 'committed';
  }

  // Returns true only the first time (the moment the stroke becomes real)
  commit() {
    if (this.state !== 'pending') return false;
    this.clear();
    this.state = 'committed';
    this.onCommit();
    return true;
  }

  // Returns true if the stroke was still pending (so nothing was painted or sent yet)
  discard() {
    if (this.state !== 'pending') return false;
    this.clear();
    this.state = 'discarded';
    return true;
  }

  clear() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
