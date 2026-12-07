import { useCallback, useEffect, useRef } from 'react';
import { connectSocket } from '../socket/socket.js';

// Whiteboard networking (Phases 25-26).
//   sendDraw(payload)        send a piece of my stroke to the others
//   subscribeDraw(fn)        fn(message) is called for every piece someone else draws
//   sendClear()              wipe the board for everybody
//   subscribeClear(fn)       fn({ socketId, name }) is called when somebody else clears it
// The subscribe functions return an unsubscribe function.
// Listens from the moment I join, even while the board is closed, so strokes drawn by the
// others are already there when I open it. Call it AFTER usePeers (it creates the socket).
export default function useWhiteboardSocket(enabled) {
  const drawListenersRef = useRef(new Set());
  const clearListenersRef = useRef(new Set());

  useEffect(() => {
    if (!enabled) return undefined;
    const socket = connectSocket();
    const onDraw = (message) => drawListenersRef.current.forEach((fn) => fn(message));
    const onClear = (message) => clearListenersRef.current.forEach((fn) => fn(message));
    socket.on('draw', onDraw);
    socket.on('draw-clear', onClear);
    return () => {
      socket.off('draw', onDraw);
      socket.off('draw-clear', onClear);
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

  return { sendDraw, subscribeDraw, sendClear, subscribeClear };
}
