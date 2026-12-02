// Helpers for RTCPeerConnection.
// Phase 11 adds STUN servers and trickle ICE; for now only local (host) candidates are used,
// which is enough for tabs on the same computer or devices on the same Wi-Fi.
export const ICE_SERVERS = [];

export const createPeerConnection = () => new RTCPeerConnection({ iceServers: ICE_SERVERS });

// Wait until the browser has finished collecting ICE candidates, so they are all
// inside the SDP we send. (Phase 11 replaces this with trickle ICE.)
export const waitForIceGathering = (pc, timeoutMs = 2500) =>
  new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') {
      resolve();
      return;
    }
    const done = () => {
      pc.removeEventListener('icegatheringstatechange', onChange);
      clearTimeout(timer);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    const timer = setTimeout(done, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onChange);
  });

// Plain object that is safe to send through Socket.io
export const toPlainSdp = (description) => ({ type: description.type, sdp: description.sdp });
