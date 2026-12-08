import { useEffect, useState } from 'react';
import { FALLBACK_ICE_SERVERS, loadIceServers } from '../lib/iceServers.js';

// Loads the STUN/TURN list before the call starts (Phase 32).
//   ready:      true once the list is here (or the fallback is chosen)
//   iceServers: the list for RTCPeerConnection
//   hasTurn:    the server offered a TURN relay
export default function useIceServers(enabled) {
  const [state, setState] = useState({ ready: false, iceServers: FALLBACK_ICE_SERVERS, hasTurn: false });

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    loadIceServers().then((result) => {
      if (active) setState({ ready: true, iceServers: result.iceServers, hasTurn: result.turn });
    });
    return () => {
      active = false;
    };
  }, [enabled]);

  return state;
}
