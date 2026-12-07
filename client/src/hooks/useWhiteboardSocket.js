import { useCallback, useEffect, useRef } from 'react';
import { connectSocket } from '../socket/socket.js';

// Whiteboard networking (Phase 25).
//   sendDraw(payload)        send a piece of my stroke to the others
//   subscribeDraw(fn)        fn(message) is called for every piece someone else draws;
//                            returns an unsubscribe function
// Listens from the moment I join, even while the board is closed, so strokes drawn by the
// others are already there when I open it. Call it AFTER usePeers (it creates the socket).
export default function useWhiteboardSocket(enabled) {
  const listenersRef = useRef(new Set());

  useEffect(() => {
    if (!enabled) return undefined;
    const socket = connectSocket();
    const onDraw = (message) => listenersRef.current.forEach((fn) => fn(message));
    socket.on('draw', onDraw);
    return () => socket.off('draw', onDraw);
  }, [enabled]);

  const sendDraw = useCallback((payload) => {
    const socket = connectSocket();
    if (socket.connected) socket.emit('draw', payload); // offline: drop, do not replay old strokes later
  }, []);

  const subscribeDraw = useCallback((fn) => {
    listenersRef.current.add(fn);
    return () => listenersRef.current.delete(fn);
  }, []);

  return { sendDraw, subscribeDraw };
}
