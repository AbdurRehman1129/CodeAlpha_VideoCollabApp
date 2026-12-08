import { useCallback, useEffect, useState } from 'react';
import { connectSocket, getSocket } from '../socket/socket.js';

// Host only: the people waiting at the door.
//   requests: [{ socketId, userId, name }]
//   admit(socketId) / deny(socketId) -> Promise<string>  ('' on success, otherwise an error message)
// The server sends the whole list when the host joins ('waiting-list'), then one message per
// change ('join-request', 'join-request-cancelled').
export default function useJoinRequests(enabled) {
  const [requests, setRequests] = useState([]);

  useEffect(() => {
    if (!enabled) return undefined;
    const socket = connectSocket();

    const onList = (list) => setRequests(Array.isArray(list) ? list : []);
    const onRequest = (entry) =>
      setRequests((prev) =>
        prev.some((r) => r.socketId === entry.socketId) ? prev : [...prev, entry]
      );
    const onCancelled = ({ socketId }) =>
      setRequests((prev) => prev.filter((r) => r.socketId !== socketId));

    socket.on('waiting-list', onList);
    socket.on('join-request', onRequest);
    socket.on('join-request-cancelled', onCancelled);
    return () => {
      socket.off('waiting-list', onList);
      socket.off('join-request', onRequest);
      socket.off('join-request-cancelled', onCancelled);
      setRequests([]);
    };
  }, [enabled]);

  const answer = useCallback(
    (event) => (socketId) =>
      new Promise((resolve) => {
        const socket = getSocket();
        if (!socket || !socket.connected) return resolve('You are offline right now');
        socket.emit(event, { socketId }, (res) => {
          // Whatever the answer, this request is finished (or no longer exists)
          setRequests((prev) => prev.filter((r) => r.socketId !== socketId));
          resolve(res && res.ok ? '' : (res && res.message) || 'Something went wrong');
        });
      }),
    []
  );

  return { requests, admit: answer('admit-user'), deny: answer('deny-user') };
}
