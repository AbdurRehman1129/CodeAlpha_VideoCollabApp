import { useCallback, useEffect, useRef } from 'react';
import { connectSocket } from '../socket/socket.js';

// Whiteboard networking (Phases 25-26).
//   sendDraw(payload)        send a piece of my stroke to the others
//   subscribeDraw(fn)        fn(message) is called for every piece someone else draws
//   sendClear()              wipe the board for everybody
//   subscribeClear(fn)       fn({ socketId, name }) is called when somebody else clears it
//   subscribeHistory(fn)     fn({ reset, strokes }) is called with the drawing that already
//                            existed when I joined (Phase 27)
// The subscribe functions return an unsubscribe function.
// Listens from the moment I join, even while the board is closed, so strokes drawn by the
// others are already there when I open it. Call it AFTER usePeers (it creates the socket).
export default function useWhiteboardSocket(enabled) {
  const drawListenersRef = useRef(new Set());
  const clearListenersRef = useRef(new Set());
  const historyListenersRef = useRef(new Set());
  // The history messages of my latest join (everything since the last reset). A listener that
  // subscribes AFTER they arrived still gets them, so the board can never miss its history.
  const historyLogRef = useRef([]);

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
    socket.on('draw', onDraw);
    socket.on('draw-clear', onClear);
    socket.on('whiteboard-history', onHistory);
    return () => {
      socket.off('draw', onDraw);
      socket.off('draw-clear', onClear);
      socket.off('whiteboard-history', onHistory);
      historyLogRef.current = [];
    };
  }, [enabled]);

  const sendDraw = useCallback((payload) => {
    const socket = connectSocket();
    if (socket.connected) socket.emit('draw', payload); // offline: drop, do not replay old strokes later
  }, []);

  const sendClear = useCallback(() => {
    const socket = connectSocket();
    if (socket.connected) socket.emit('draw-clear');
  }, []);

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

  return { sendDraw, subscribeDraw, sendClear, subscribeClear, subscribeHistory };
}
