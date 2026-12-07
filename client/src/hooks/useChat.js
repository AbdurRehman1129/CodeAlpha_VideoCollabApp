import { useCallback, useEffect, useRef, useState } from 'react';
import { connectSocket } from '../socket/socket.js';
import { decryptText, encryptText } from '../lib/crypto.js';

const MAX_MESSAGES = 300; // keep the list (and memory) bounded in a long call

// Room text chat.
//   messages: [{ id, socketId, name, text, ts, mine, state }]
//             state: 'pending' (decrypting) | 'ok' | 'failed' (wrong key or damaged)
//             text is the DECRYPTED text; it is null unless state is 'ok'
//   unread:   number of messages from OTHERS that arrived while the chat panel was closed
//   send(text) -> Promise<{ ok, message? }>   (encrypts with the room key first)
// Phase 29: what travels through the server is ciphertext only. The room key (CryptoKey)
// never leaves the browser.
// Listens from the moment I join, even when the panel is closed, so the unread badge works.
// Call it AFTER usePeers (which creates the shared socket).
export default function useChat(enabled, panelOpen, roomKey) {
  const [messages, setMessages] = useState([]);
  const [unread, setUnread] = useState(0);
  const openRef = useRef(panelOpen);
  openRef.current = panelOpen;
  const keyRef = useRef(roomKey);
  keyRef.current = roomKey;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  // Decrypt one message and update it in the list
  const decryptMessage = useCallback(async (id, cipher, key) => {
    let patch;
    try {
      patch = { text: await decryptText(key, cipher), state: 'ok' };
    } catch {
      patch = { text: null, state: 'failed' };
    }
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    const socket = connectSocket();

    const onMessage = (msg) => {
      if (!msg || typeof msg.text !== 'string' || typeof msg.id !== 'string') return;
      const mine = msg.socketId === socket.id;
      setMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        const next = [...prev, { ...msg, cipher: msg.text, text: null, state: 'pending', mine }];
        return next.length > MAX_MESSAGES ? next.slice(next.length - MAX_MESSAGES) : next;
      });
      if (!mine && !openRef.current) setUnread((n) => n + 1);
      if (keyRef.current) decryptMessage(msg.id, msg.text, keyRef.current);
    };

    socket.on('chat-message', onMessage);
    return () => {
      socket.off('chat-message', onMessage);
      setMessages([]); // a new room starts with an empty chat
      setUnread(0);
    };
  }, [enabled, decryptMessage]);

  // The key arrived (or was pasted) after some messages: decrypt the ones waiting or failed
  useEffect(() => {
    if (!roomKey) return;
    messagesRef.current
      .filter((m) => m.state !== 'ok')
      .forEach((m) => decryptMessage(m.id, m.cipher, roomKey));
  }, [roomKey, decryptMessage]);

  // Opening the panel marks everything as read
  useEffect(() => {
    if (panelOpen) setUnread(0);
  }, [panelOpen]);

  const send = useCallback(
    async (text) => {
      if (!keyRef.current) return { ok: false, message: 'No encryption key: paste the invite link first' };
      let cipher;
      try {
        cipher = await encryptText(keyRef.current, text);
      } catch (err) {
        return { ok: false, message: err.message || 'Could not encrypt the message' };
      }
      return new Promise((resolve) => {
        const socket = connectSocket();
        if (!socket.connected) return resolve({ ok: false, message: 'Not connected, try again' });
        socket.timeout(5000).emit('chat-message', { text: cipher }, (err, res) => {
          if (err) return resolve({ ok: false, message: 'No response from the server' });
          resolve(res || { ok: false, message: 'Could not send the message' });
        });
      });
    },
    []
  );

  return { messages, unread, send };
}
