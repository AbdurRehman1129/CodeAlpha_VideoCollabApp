import { useEffect, useState } from 'react';
import { connectSocket, disconnectSocket } from '../socket/socket.js';

// Connects to the server, joins the room and keeps the participant list up to date.
// status: 'idle' | 'connecting' | 'joined' | 'error' | 'replaced'
export default function useRoomSocket(roomId, enabled = true) {
  const [participants, setParticipants] = useState([]); // everyone except me
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');
  const [mySocketId, setMySocketId] = useState(null);

  useEffect(() => {
    if (!enabled) return undefined;

    let active = true;
    const socket = connectSocket();
    setStatus('connecting');
    setError('');
    setParticipants([]);

    // Runs on the first connect AND after every automatic reconnect
    const join = () => {
      socket.emit('join-room', { roomId }, (res) => {
        if (!active) return;
        if (res && res.ok) {
          setMySocketId(socket.id);
          setStatus('joined');
          setError('');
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
      setStatus('error');
      setError(err.message || 'Could not connect to the server');
    };

    // The same account joined this room from another tab/device: this session is over
    const onSessionReplaced = () => {
      if (!active) return;
      setStatus('replaced');
      setError('');
      setParticipants([]);
    };

    const onDisconnect = () => {
      if (!active) return;
      setStatus('connecting'); // socket.io retries automatically
      setParticipants([]);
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

  return { participants, status, error, mySocketId };
}
