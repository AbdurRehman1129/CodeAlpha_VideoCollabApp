// Helpers for RTCPeerConnection.
//
// STUN servers let a browser discover its public address, which is needed when two people
// are on different networks. If the two devices are behind strict NATs (some mobile data
// connections, corporate Wi-Fi) STUN is not enough and a TURN server relays the call
// (Phase 32). The server list comes from the backend (lib/iceServers.js).
//
// Testing TURN: open the room with ?relay=1 at the end of the address. The browser then
// refuses direct connections and ONLY uses the TURN relay, so the call works only if TURN does.
export const forceRelay = () => {
  try {
    return new URLSearchParams(window.location.search).get('relay') === '1';
  } catch {
    return false;
  }
};

export const createPeerConnection = (iceServers) => {
  const config = { iceServers };
  if (forceRelay()) config.iceTransportPolicy = 'relay';
  return new RTCPeerConnection(config);
};

// Plain object that is safe to send through Socket.io
export const toPlainSdp = (description) => ({ type: description.type, sdp: description.sdp });

// Friendly text for RTCPeerConnection.connectionState
export const describeConnectionState = (state) =>
  ({
    new: 'Starting...',
    connecting: 'Connecting...',
    connected: 'Connected',
    disconnected: 'Reconnecting...',
    failed: 'Connection failed',
    closed: 'Closed',
  })[state] || '';

// States where we should show a "connecting" overlay on the tile
export const isBusyState = (state) => ['new', 'connecting', 'disconnected'].includes(state);
