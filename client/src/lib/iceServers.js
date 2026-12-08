import api from '../api/axios.js';

// STUN-only list: used when the server cannot be asked (calls on the same network still work)
export const FALLBACK_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

const CACHE_MS = 5 * 60 * 1000; // TURN credentials can expire, so ask again now and then
let cached = null; // { at, result }

// Asks the server for the STUN/TURN list (Phase 32). The TURN password lives only on the
// server. Always resolves: { iceServers, turn, fromServer }.
export async function loadIceServers() {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.result;
  try {
    const res = await api.get('/ice-servers', { timeout: 6000 });
    const iceServers = res.data && res.data.iceServers;
    if (!Array.isArray(iceServers) || iceServers.length === 0) throw new Error('empty list');
    const result = { iceServers, turn: res.data.turn === true, fromServer: true };
    cached = { at: Date.now(), result };
    return result;
  } catch (err) {
    console.warn('[webrtc] could not load ICE servers, using STUN only:', err.message);
    return { iceServers: FALLBACK_ICE_SERVERS, turn: false, fromServer: false };
  }
}
