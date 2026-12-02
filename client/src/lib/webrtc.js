// Helpers for RTCPeerConnection.
//
// STUN servers let a browser discover its public address, which is needed when two people
// are on different networks. If the two devices are behind strict NATs (some mobile data
// connections, corporate Wi-Fi) STUN is not enough and a TURN server is required: Phase 32.
export const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export const createPeerConnection = () => new RTCPeerConnection({ iceServers: ICE_SERVERS });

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
