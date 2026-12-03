import { useCallback, useEffect, useRef, useState } from 'react';
import { connectSocket } from '../socket/socket.js';
import PeerManager from '../lib/PeerManager.js';

// React wrapper around PeerManager.
// Returns { peers, setOutgoingVideo }
//   peers: one item per remote user { socketId, userId, name, micOn, cameraOn, sharing, stream, state, isCaller }
//   setOutgoingVideo(track | null): send my screen (or back to the camera) to everyone
//
// Must be called BEFORE useRoomSocket in the component so that the manager's socket
// listeners exist before the server sends 'existing-users'.
export default function usePeers(localStream, enabled) {
  const [peers, setPeers] = useState([]);

  const managerRef = useRef(null);
  const localStreamRef = useRef(localStream);
  localStreamRef.current = localStream;

  useEffect(() => {
    if (!enabled) return undefined;

    const socket = connectSocket();
    const manager = new PeerManager({
      socket,
      getLocalStream: () => localStreamRef.current,
      onChange: setPeers,
    });
    managerRef.current = manager;
    if (import.meta.env.DEV) window.__peers = manager.peers; // handy in the console

    return () => {
      manager.destroy();
      managerRef.current = null;
      setPeers([]);
      if (import.meta.env.DEV && window.__peers === manager.peers) delete window.__peers;
    };
  }, [enabled]);

  const setOutgoingVideo = useCallback(
    (track) => (managerRef.current ? managerRef.current.setOutgoingVideo(track) : Promise.resolve()),
    []
  );

  return { peers, setOutgoingVideo };
}
