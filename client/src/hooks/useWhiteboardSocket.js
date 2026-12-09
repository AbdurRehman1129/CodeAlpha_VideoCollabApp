import { useCallback, useEffect, useRef, useState } from 'react';
import { connectSocket } from '../socket/socket.js';

// Whiteboard networking (Phases 25-26).
//   sendDraw(payload)        send a piece of my stroke to the others
//   subscribeDraw(fn)        fn(message) is called for every piece someone else draws
//   sendUndo(strokeId)       take back one of my strokes for everybody
//   subscribeUndo(fn)        fn({ socketId, strokeId }) when somebody else undoes a stroke
//   sendClear()              wipe the board for everybody
//   subscribeClear(fn)       fn({ socketId, name }) is called when somebody else clears it
//   subscribeHistory(fn)     fn({ reset, strokes }) is called with the drawing that already
//                            existed when I joined (Phase 27)
//   board                    { ownerSocketId, ownerName, participantsCanDraw, mine, message, seq }
//                            who holds the drawing turn. Only that person can draw or clear.
//   claimBoard({ force })    take the turn (resolves { ok, message })
//   releaseBoard({ force })  give it back (the host can force it to stop somebody)
//   setParticipantsCanDraw(bool)  host setting
// The subscribe functions return an unsubscribe function.
// Listens from the moment I join, even while the board is closed, so strokes drawn by the
// others are already there when I open it. Call it AFTER usePeers (it creates the socket).
export default function useWhiteboardSocket(enabled) {
  const drawListenersRef = useRef(new Set());
  const clearListenersRef = useRef(new Set());
  const historyListenersRef = useRef(new Set());
  const undoListenersRef = useRef(new Set());
  // The history messages of my latest join (everything since the last reset). A listener that
  // subscribes AFTER they arrived still gets them, so the board can never miss its history.
  const historyLogRef = useRef([]);
  const [board, setBoard] = useState({
    ownerSocketId: null,
    ownerName: '',
    participantsCanDraw: true,
    mine: false,
    message: '',
    seq: 0,
  });

  useEffect(() => {
    if (!enabled) return undefined;
    const socket = connectSocket();
    const onDraw = (message) => drawListenersRef.current.forEach((fn) => fn(message));
    const onClear = (message) => clearListenersRef.current.forEach((fn) => fn(message));
    const onHistory = (message) => {
      if (!message || !Array.isArray(message.strokes)) return;
      if (message.reset === true) historyLogRef.current = [];
      historyLogRef.current.push(message);
      historyListenersRef.current.forEach((fn) => fn(message));
    };
    const onBoardState = (m) => {
      if (!m || typeof m !== 'object') return;
      setBoard((old) => ({
        ownerSocketId: typeof m.ownerSocketId === 'string' ? m.ownerSocketId : null,
        ownerName: typeof m.ownerName === 'string' ? m.ownerName : '',
        participantsCanDraw: m.participantsCanDraw !== false,
        mine: typeof m.ownerSocketId === 'string' && m.ownerSocketId === socket.id,
        message: typeof m.message === 'string' ? m.message : '',
        seq: old.seq + 1,
      }));
    };
    socket.on('board-state', onBoardState);
    socket.on('draw', onDraw);
    const onUndo = (message) => undoListenersRef.current.forEach((fn) => fn(message));
    socket.on('draw-undo', onUndo);
    socket.on('draw-clear', onClear);
    socket.on('whiteboard-history', onHistory);
    return () => {
      socket.off('board-state', onBoardState);
      socket.off('draw', onDraw);
      socket.off('draw-undo', onUndo);
      socket.off('draw-clear', onClear);
      socket.off('whiteboard-history', onHistory);
      historyLogRef.current = [];
    };
  }, [enabled]);

  const sendDraw = useCallback((payload) => {
    const socket = connectSocket();
    if (socket.connected) socket.emit('draw', payload); // offline: drop, do not replay old strokes later
  }, []);

  const sendUndo = useCallback((strokeId) => {
    const socket = connectSocket();
    if (socket.connected) socket.emit('draw-undo', { strokeId });
  }, []);

  const subscribeUndo = useCallback((fn) => {
    undoListenersRef.current.add(fn);
    return () => undoListenersRef.current.delete(fn);
  }, []);

  const sendClear = useCallback(() => {
    const socket = connectSocket();
    if (socket.connected) socket.emit('draw-clear');
  }, []);

  const ask = useCallback(
    (event, payload) =>
      new Promise((resolve) => {
        const socket = connectSocket();
        if (!socket.connected) return resolve({ ok: false, message: 'Not connected' });
        const timer = setTimeout(() => resolve({ ok: false, message: 'No answer from the server' }), 5000);
        socket.emit(event, payload, (reply) => {
          clearTimeout(timer);
          resolve(reply || { ok: false });
        });
        return undefined;
      }),
    []
  );
  const claimBoard = useCallback((opts) => ask('board-claim', opts || {}), [ask]);
  const releaseBoard = useCallback((opts) => ask('board-release', opts || {}), [ask]);
  const setParticipantsCanDraw = useCallback(
    (value) => ask('board-setting', { participantsCanDraw: value === true }),
    [ask]
  );

  const subscribeDraw = useCallback((fn) => {
    drawListenersRef.current.add(fn);
    return () => drawListenersRef.current.delete(fn);
  }, []);

  const subscribeClear = useCallback((fn) => {
    clearListenersRef.current.add(fn);
    return () => clearListenersRef.current.delete(fn);
  }, []);

  const subscribeHistory = useCallback((fn) => {
    historyListenersRef.current.add(fn);
    historyLogRef.current.forEach((message) => fn(message)); // what already arrived
    return () => historyListenersRef.current.delete(fn);
  }, []);

  return {
    sendDraw,
    subscribeDraw,
    sendClear,
    subscribeClear,
    subscribeHistory,
    sendUndo,
    subscribeUndo,
    board,
    claimBoard,
    releaseBoard,
    setParticipantsCanDraw,
  };
}
