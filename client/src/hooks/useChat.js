import { useCallback, useEffect, useRef, useState } from 'react';
import { connectSocket } from '../socket/socket.js';

const MAX_MESSAGES = 300; // keep the list (and memory) bounded in a long call

// Room text chat.
//   messages: [{ id, socketId, name, text, ts, mine }]
//   unread:   number of messages from OTHERS that arrived while the chat panel was closed
//   send(text) -> Promise<{ ok, message? }>
// Listens from the moment I join, even when the panel is closed, so the unread badge works.
// Call it AFTER usePeers (which creates the shared socket).
export default function useChat(enabled, panelOpen) {
  const [messages, setMessages] = useState([]);
  const [unread, setUnread] = useState(0);
  const openRef = useRef(panelOpen);
  openRef.current = panelOpen;

  useEffect(() => {
    if (!enabled) return undefined;
    const socket = connectSocket();

    const onMessage = (msg) => {
      if (!msg || typeof msg.text !== 'string' || typeof msg.id !== 'string') return;
      const mine = msg.socketId === socket.id;
      setMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        const next = [...prev, { ...msg, mine }];
        return next.length > MAX_MESSAGES ? next.slice(next.length - MAX_MESSAGES) : next;
      });
      if (!mine && !openRef.current) setUnread((n) => n + 1);
    };

    socket.on('chat-message', onMessage);
    return () => {
      socket.off('chat-message', onMessage);
      setMessages([]); // a new room starts with an empty chat
      setUnread(0);
    };
  }, [enabled]);

  // Opening the panel marks everything as read
  useEffect(() => {
    if (panelOpen) setUnread(0);
  }, [panelOpen]);

  const send = useCallback(
    (text) =>
      new Promise((resolve) => {
        const socket = connectSocket();
        if (!socket.connected) return resolve({ ok: false, message: 'Not connected, try again' });
        socket.timeout(5000).emit('chat-message', { text }, (err, res) => {
          if (err) return resolve({ ok: false, message: 'No response from the server' });
          resolve(res || { ok: false, message: 'Could not send the message' });
        });
      }),
    []
  );

  return { messages, unread, send };
}
