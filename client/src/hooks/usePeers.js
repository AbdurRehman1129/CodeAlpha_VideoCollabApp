import { useCallback, useEffect, useRef, useState } from 'react';
import { connectSocket } from '../socket/socket.js';
import PeerManager from '../lib/PeerManager.js';

// React wrapper around PeerManager.
// iceServers: the STUN/TURN list (Phase 32), already loaded when `enabled` is true.
// Returns { peers, setOutgoingVideo, sendData, broadcastData, onData, getOpenChannels }
//   peers: one item per remote user { socketId, userId, name, micOn, cameraOn, sharing, stream, state, isCaller }
//   setOutgoingVideo(track | null): send my screen (or back to the camera) to everyone
//   sendData(socketId, data) -> boolean      send over the data channel to one person
//   broadcastData(data) -> { sent, total }   send to everyone
//   getOpenChannels() -> [{ socketId, name, channel }]  data channels that are open now
//   onData(fn) -> unsubscribe                fn({ from, name, data }) for every incoming message
//
// Must be called BEFORE useRoomSocket in the component so that the manager's socket
// listeners exist before the server sends 'existing-users'.
export default function usePeers(localStream, enabled, iceServers) {
  const [peers, setPeers] = useState([]);

  const managerRef = useRef(null);
  const localStreamRef = useRef(localStream);
  localStreamRef.current = localStream;
  const iceServersRef = useRef(iceServers); // the list is loaded before `enabled` becomes true
  iceServersRef.current = iceServers;
  // Components can subscribe before the manager exists, so the listeners live here
  const dataListenersRef = useRef(new Set());

  useEffect(() => {
    if (!enabled) return undefined;

    const socket = connectSocket();
    const manager = new PeerManager({
      socket,
      getLocalStream: () => localStreamRef.current,
      iceServers: iceServersRef.current,
      onChange: setPeers,
      onData: (message) => dataListenersRef.current.forEach((fn) => fn(message)),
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

  const sendData = useCallback(
    (id, data) => (managerRef.current ? managerRef.current.sendData(id, data) : false),
    []
  );

  const broadcastData = useCallback(
    (data) => (managerRef.current ? managerRef.current.broadcastData(data) : { sent: 0, total: 0 }),
    []
  );

  const getOpenChannels = useCallback(
    () => (managerRef.current ? managerRef.current.getOpenChannels() : []),
    []
  );

  const onData = useCallback((fn) => {
    dataListenersRef.current.add(fn);
    return () => dataListenersRef.current.delete(fn);
  }, []);

  return { peers, setOutgoingVideo, sendData, broadcastData, onData, getOpenChannels };
}
