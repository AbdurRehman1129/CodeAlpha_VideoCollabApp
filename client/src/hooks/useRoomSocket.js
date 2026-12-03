import { useEffect, useState } from 'react';
import { connectSocket, disconnectSocket } from '../socket/socket.js';

// The server rejects a bad/expired token with an 'Authentication error: ...' message.
// Everything else (xhr poll error, websocket error, timeout) is a network problem.
const isAuthError = (err) => /^authentication error/i.test((err && err.message) || '');

// Connects to the server, joins the room and keeps the participant list up to date.
// status: 'idle' | 'connecting' | 'joined' | 'error' | 'replaced'
// offline: true while the connection is down and socket.io is retrying (Wi-Fi dropped, server
//          restarting). The user stays in the room and is re-joined automatically.
export default function useRoomSocket(roomId, enabled = true) {
  const [participants, setParticipants] = useState([]); // everyone except me
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');
  const [mySocketId, setMySocketId] = useState(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    if (!enabled) return undefined;

    let active = true;
    const socket = connectSocket();
    setStatus('connecting');
    setError('');
    setParticipants([]);

    // Runs on the first connect AND after every automatic reconnect
    let joinTries = 0;
    const join = () => {
      setOffline(false);
      socket.emit('join-room', { roomId }, (res) => {
        if (!active) return;
        if (res && res.ok) {
          joinTries = 0;
          setMySocketId(socket.id);
          setStatus('joined');
          setError('');
        } else if (res && res.message === 'Could not join the room' && joinTries < 3) {
          joinTries += 1; // temporary server hiccup (database busy): try again
          setTimeout(() => active && socket.connected && join(), 1000);
        } else {
          setStatus('error');
          setError((res && res.message) || 'Could not join the room');
        }
      });
    };

    const onExistingUsers = (users) => {
      if (active) setParticipants(users);
    };

    const onUserJoined = (user) => {
      if (!active) return;
      setParticipants((prev) =>
        prev.some((u) => u.socketId === user.socketId) ? prev : [...prev, user]
      );
    };

    const onUserLeft = (user) => {
      if (!active) return;
      setParticipants((prev) => prev.filter((u) => u.socketId !== user.socketId));
    };

    const onConnectError = (err) => {
      if (!active) return;
      if (isAuthError(err)) {
        // The server refused our token: retrying will not help
        setStatus('error');
        setError(err.message || 'Authentication failed');
        return;
      }
      // Network problem: stay in the room, socket.io keeps retrying by itself
      setOffline(true);
      setStatus('connecting');
    };

    // The same account joined this room from another tab/device: this session is over
    const onSessionReplaced = () => {
      if (!active) return;
      setStatus('replaced');
      setError('');
      setParticipants([]);
    };

    const onDisconnect = (reason) => {
      if (!active) return;
      setOffline(true);
      setStatus('connecting');
      setParticipants([]);
      // socket.io only retries by itself when the network dropped. If the server closed
      // the connection on purpose, reconnect by hand.
      if (reason === 'io server disconnect') socket.connect();
    };

    socket.on('connect', join);
    socket.on('existing-users', onExistingUsers);
    socket.on('user-joined', onUserJoined);
    socket.on('user-left', onUserLeft);
    socket.on('connect_error', onConnectError);
    socket.on('session-replaced', onSessionReplaced);
    socket.on('disconnect', onDisconnect);

    if (socket.connected) join();

    return () => {
      active = false;
      socket.off('connect', join);
      socket.off('existing-users', onExistingUsers);
      socket.off('user-joined', onUserJoined);
      socket.off('user-left', onUserLeft);
      socket.off('connect_error', onConnectError);
      socket.off('session-replaced', onSessionReplaced);
      socket.off('disconnect', onDisconnect);
      disconnectSocket(); // the server removes us from the room on disconnect
    };
  }, [roomId, enabled]);

  return { participants, status, error, mySocketId, offline };
}
