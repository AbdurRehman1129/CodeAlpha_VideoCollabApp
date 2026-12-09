// Whiteboard drawing-turn test. No database, server or login needed:
//   node scripts/test-board-lock.js
const wb = require('../socket/whiteboardState');

let failed = 0;
const check = (name, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} - ${name}`);
  if (!cond) failed++;
};

const host = { socketId: 'H', name: 'Host', isHost: true };
const ali = { socketId: 'A', name: 'Ali', isHost: false };
const sara = { socketId: 'S', name: 'Sara', isHost: false };
const R = 'room1';
const piece = (id) => ({ strokeId: id, color: '#000000', size: 4, points: [{ x: 0.1, y: 0.1 }], done: false });

check('board starts free', wb.getControl(R).ownerSocketId === null);
check('nobody can draw while free', !wb.isOwner(R, 'A'));

check('Ali takes the turn', wb.claim(R, ali).ok);
check('Ali is the owner', wb.isOwner(R, 'A') && wb.getControl(R).ownerName === 'Ali');
const denied = wb.claim(R, sara);
check('Sara cannot take it while Ali draws', !denied.ok && /Ali is drawing/.test(denied.message));
check('Sara is not the owner', !wb.isOwner(R, 'S'));
check('Sara cannot "force" (not host)', !wb.claim(R, sara, { force: true }).ok);
check('Sara cannot release Ali', wb.release(R, 'S') === null && wb.isOwner(R, 'A'));

wb.addPiece(R, 'A', piece('s1'));
check('Ali stroke stored', wb.stats(R).strokes === 1);

check('Ali releases', wb.release(R, 'A') !== null && wb.getControl(R).ownerSocketId === null);
check('Ali no longer owner', !wb.isOwner(R, 'A'));

check('Sara takes it after Ali', wb.claim(R, sara).ok);
const took = wb.claim(R, host, { force: true });
check('Host takes over from Sara', took.ok && took.previous.name === 'Sara' && wb.isOwner(R, 'H'));
check('Sara lost the turn', !wb.isOwner(R, 'S'));

// Host setting: participants cannot draw
wb.release(R, 'H');
wb.claim(R, ali);
const lost = wb.setParticipantsCanDraw(R, false);
check('turning drawing off ends Ali turn', lost && lost.name === 'Ali' && wb.getControl(R).ownerSocketId === null);
check('participants cannot claim when off', !wb.claim(R, sara).ok);
check('host can still claim when off', wb.claim(R, host).ok);
check('host turn survives the setting', wb.setParticipantsCanDraw(R, false) === null && wb.isOwner(R, 'H'));
wb.release(R, 'H');
wb.setParticipantsCanDraw(R, true);
check('participants can claim again when on', wb.claim(R, sara).ok);

// Leaving frees the board
wb.userLeft(R, 'S');
check('owner leaving frees the board', wb.getControl(R).ownerSocketId === null);

// Idle expiry
wb.claim(R, ali);
check('fresh turn does not expire', wb.expireIdle(Date.now(), 1000).length === 0);
const expired = wb.expireIdle(Date.now() + 5000, 1000);
check('idle turn expires', expired.length === 1 && expired[0].name === 'Ali' && !wb.isOwner(R, 'A'));
wb.claim(R, ali);
wb.touch(R, 'A');
check('activity keeps the turn', wb.expireIdle(Date.now(), 1000).length === 0);

// Undo: only a finished stroke, only by its author
wb.release(R, 'A');
wb.claim(R, ali);
wb.addPiece(R, 'A', { ...piece('u1'), done: true });
wb.addPiece(R, 'A', piece('u2')); // still being drawn
const before = wb.stats(R).strokes;
check('cannot undo an unfinished stroke', wb.removeStroke(R, 'A', 'u2') === false);
check('cannot undo somebody else stroke', wb.removeStroke(R, 'S', 'u1') === false);
check('cannot undo an unknown stroke', wb.removeStroke(R, 'A', 'nope') === false);
check('author undoes a finished stroke', wb.removeStroke(R, 'A', 'u1') === true && wb.stats(R).strokes === before - 1);
check('late joiners no longer get the undone stroke', !wb.getHistoryBatches(R).some((b) => b.strokes.some((x) => x.strokeId === 'u1')));
check('undoing twice does nothing', wb.removeStroke(R, 'A', 'u1') === false);
wb.addPiece(R, 'A', { ...piece('u1'), done: true });
check('redo (sending again) brings it back', wb.stats(R).strokes === before);

// Notifier is called when the owner leaves
let notified = 0;
wb.setNotifier(() => notified++);
wb.userLeft(R, 'A');
check('others are notified when the owner leaves', notified === 1);

wb.dropRoom(R);
check('empty room forgets its settings', wb.getControl(R).participantsCanDraw === true);

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
