import { useEffect } from 'react';
import { getSocket, disconnectSocket } from '../socket/socket.js';

// Tell the server (and so everyone else in the room) right away when this tab is closed or
// the page is left, instead of waiting for the connection to time out (about 18 seconds).
// 'pagehide' is the reliable event on phones (iOS Safari, Android Chrome);
// 'beforeunload' often does not fire there.
export default function useLeaveOnUnload(enabled) {
  useEffect(() => {
    if (!enabled) return undefined;

    const onPageHide = () => {
      const socket = getSocket();
      if (socket && socket.connected) socket.emit('leave-room');
      disconnectSocket();
    };

    // Browsers may keep a "frozen" copy of the page (back/forward cache) and show it again
    // later. Our connections are gone by then, so start fresh with a reload.
    const onPageShow = (event) => {
      if (event.persisted) window.location.reload();
    };

    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [enabled]);
}
