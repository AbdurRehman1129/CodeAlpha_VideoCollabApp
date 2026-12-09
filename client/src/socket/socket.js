import { io } from 'socket.io-client';

// Where Socket.io connects. VITE_SOCKET_URL wins; if it is not set the API address is used
// (frontend and backend are one server here). An EMPTY value means "same origin" (used by
// npm run dev:lan through the Vite proxy).
const SOCKET_URL =
  import.meta.env.VITE_SOCKET_URL ?? import.meta.env.VITE_API_URL ?? 'http://localhost:5000';

let socket = null;

// Returns the shared socket, creating it (with the JWT) if needed
export const connectSocket = () => {
  if (socket) return socket;
  socket = io(SOCKET_URL || undefined, {
    auth: { token: localStorage.getItem('vc:token') },
    reconnection: true,
    reconnectionDelay: 1000,
  });
  return socket;
};

export const getSocket = () => socket;

export const disconnectSocket = () => {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
};
