import { useEffect, useRef, useState } from 'react';
import { connectSocket } from '../socket/socket.js';

const NONE = { mic: false, camera: false };

// Did the host lock MY microphone / camera? Call BEFORE useRoomSocket, so the listener
// exists before we join. onNotice(text) reports changes made by the host.
export default function useHostLocks(enabled, onNotice) {
  const [locks, setLocks] = useState(NONE);
  const current = useRef(NONE);

  useEffect(() => {
    if (!enabled) return undefined;
    const socket = connectSocket();
    const onLocks = ({ socketId, micLocked, camLocked, by }) => {
      if (socketId !== socket.id) return; // about somebody else
      const prev = current.current;
      const next = { mic: !!micLocked, camera: !!camLocked };
      current.current = next;
      setLocks(next);
      if (!by) return;
      if (next.mic !== prev.mic) {
        onNotice(next.mic ? `${by} muted you` : `${by} allowed you to unmute`);
      }
      if (next.camera !== prev.camera) {
        onNotice(next.camera ? `${by} turned off your camera` : `${by} allowed you to use your camera`);
      }
    };
    socket.on('user-locks', onLocks);
    return () => {
      socket.off('user-locks', onLocks);
      current.current = NONE;
      setLocks(NONE);
    };
  }, [enabled, onNotice]);

  return locks;
}
