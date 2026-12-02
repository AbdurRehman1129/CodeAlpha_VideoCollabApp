import { useEffect, useRef, useState } from 'react';
import { connectSocket } from '../socket/socket.js';
import { createPeerConnection, toPlainSdp } from '../lib/webrtc.js';

const MAX_RETRIES = 3; // how many times we re-dial a broken connection
const CONNECT_TIMEOUT_MS = 15000; // a call must connect within this time
const DISCONNECT_GRACE_MS = 5000; // 'disconnected' often heals itself, wait a bit first
const FAILED_RETRY_DELAY_MS = 1000;

// Rule: the person who JOINS LATER calls everyone who is already in the room.
//   joiner  -> 'existing-users' -> createOffer  -> 'offer'  -> existing user
//   existing user               -> createAnswer -> 'answer' -> joiner
// Both sides then trickle their network addresses as 'ice-candidate' events.
// Candidates that arrive before the remote description is set are queued.
//
// Phase 12 adds: automatic re-dial when a connection fails or never connects
// (only the CALLER re-dials, so both sides never offer at the same time),
// connection-state logging, and a log of which network path was selected.
//
// Must be called BEFORE useRoomSocket in the component so that its listeners exist
// before the server sends 'existing-users'.
export default function useWebRTC(localStream, enabled) {
  const [remoteStreams, setRemoteStreams] = useState({}); // socketId -> MediaStream
  const [peerStates, setPeerStates] = useState({}); // socketId -> connection state text
  const peersRef = useRef(new Map()); // socketId -> RTCPeerConnection

  const localStreamRef = useRef(localStream);
  localStreamRef.current = localStream;

  useEffect(() => {
    if (!enabled) return undefined;

    let active = true;
    const socket = connectSocket();
    const peers = peersRef.current;
    const pending = new Map(); // socketId -> ICE candidates that arrived too early
    const callers = new Set(); // peers that I dialled (I am the one who re-dials them)
    const timers = new Map(); // socketId -> timeout (connect timeout / grace period)
    const attempts = new Map(); // socketId -> number of re-dials so far

    if (import.meta.env.DEV) window.__peers = peers; // handy in the console while debugging

    const setState = (id, state) =>
      setPeerStates((prev) => (prev[id] === state ? prev : { ...prev, [id]: state }));

    const clearTimer = (id) => {
      const t = timers.get(id);
      if (t) clearTimeout(t);
      timers.delete(id);
    };

    const removePeer = (id) => {
      clearTimer(id);
      pending.delete(id);
      callers.delete(id);
      const pc = peers.get(id);
      if (pc) {
        pc.ontrack = null;
        pc.onicecandidate = null;
        pc.onconnectionstatechange = null;
        pc.close();
        peers.delete(id);
      }
      setRemoteStreams((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setPeerStates((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    };

    // Remove a peer for good (they left): also forget the retry counter
    const forgetPeer = (id) => {
      attempts.delete(id);
      removePeer(id);
    };

    const closeAll = () => {
      Array.from(peers.keys()).forEach(forgetPeer);
      attempts.clear();
    };

    // Which network path did the browser pick? host = same network, srflx = through STUN,
    // relay = through a TURN server.
    const logSelectedPath = async (pc, id) => {
      try {
        const stats = await pc.getStats();
        let pair = null;
        stats.forEach((r) => {
          if (r.type === 'transport' && r.selectedCandidatePairId) {
            pair = stats.get(r.selectedCandidatePairId);
          }
        });
        if (!pair) {
          stats.forEach((r) => {
            if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r;
          });
        }
        if (pair) {
          const local = stats.get(pair.localCandidateId);
          const remote = stats.get(pair.remoteCandidateId);
          console.log(
            `[webrtc] ${id}: media path ${local?.candidateType} <-> ${remote?.candidateType}`
          );
        }
      } catch {
        /* stats are only for debugging */
      }
    };

    // Re-dial a connection that failed or never connected. Only the caller does this.
    const recoverPeer = (id) => {
      const pc = peers.get(id);
      if (!active || !pc || !callers.has(id) || pc.connectionState === 'connected') return;

      const n = (attempts.get(id) || 0) + 1;
      if (n > MAX_RETRIES) {
        console.warn(`[webrtc] ${id}: giving up after ${MAX_RETRIES} attempts`);
        setState(id, 'failed');
        return;
      }
      attempts.set(id, n);
      console.warn(`[webrtc] ${id}: re-dialling (attempt ${n}/${MAX_RETRIES})`);
      removePeer(id);
      callPeer(id); // eslint-disable-line no-use-before-define
    };

    const createPeer = (remoteId, isCaller) => {
      const pc = createPeerConnection();
      peers.set(remoteId, pc);
      if (isCaller) callers.add(remoteId);
      setState(remoteId, 'new');

      // Give the connection a deadline
      timers.set(
        remoteId,
        setTimeout(() => {
          if (peers.get(remoteId) === pc && pc.connectionState !== 'connected') {
            console.warn(`[webrtc] ${remoteId}: not connected after ${CONNECT_TIMEOUT_MS / 1000}s`);
            recoverPeer(remoteId);
          }
        }, CONNECT_TIMEOUT_MS)
      );

      // Send my camera/mic to this person
      const stream = localStreamRef.current;
      if (stream) stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      // Their camera/mic arrives here (once for audio, once for video, same MediaStream)
      pc.ontrack = (event) => {
        const remoteStream = event.streams[0];
        if (active && peers.get(remoteId) === pc && remoteStream) {
          setRemoteStreams((prev) => ({ ...prev, [remoteId]: remoteStream }));
        }
      };

      // Send each network address the browser finds to the other person (trickle ICE)
      pc.onicecandidate = (event) => {
        if (!active || peers.get(remoteId) !== pc || !event.candidate) return;
        socket.emit('ice-candidate', { to: remoteId, candidate: event.candidate.toJSON() });
      };

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        console.log(`[webrtc] ${remoteId}: ${state}`);
        if (!active || peers.get(remoteId) !== pc) return;
        setState(remoteId, state);

        if (state === 'connected') {
          clearTimer(remoteId);
          attempts.delete(remoteId); // healthy again
          logSelectedPath(pc, remoteId);
        } else if (state === 'disconnected') {
          // Often temporary (Wi-Fi hiccup). Give it a few seconds before re-dialling.
          clearTimer(remoteId);
          timers.set(
            remoteId,
            setTimeout(() => recoverPeer(remoteId), DISCONNECT_GRACE_MS)
          );
        } else if (state === 'failed') {
          clearTimer(remoteId);
          timers.set(
            remoteId,
            setTimeout(() => recoverPeer(remoteId), FAILED_RETRY_DELAY_MS)
          );
        }
      };

      return pc;
    };

    // Add the candidates that arrived before the remote description was ready
    const flushCandidates = async (id, pc) => {
      const list = pending.get(id) || [];
      pending.delete(id);
      for (const candidate of list) {
        try {
          await pc.addIceCandidate(candidate);
        } catch (err) {
          console.warn('[webrtc] addIceCandidate (queued) failed:', err.message);
        }
      }
    };

    const handleIceCandidate = async ({ from, candidate }) => {
      const pc = peers.get(from);
      if (pc && pc.remoteDescription) {
        try {
          await pc.addIceCandidate(candidate);
        } catch (err) {
          console.warn('[webrtc] addIceCandidate failed:', err.message);
        }
      } else {
        const list = pending.get(from) || [];
        if (list.length < 100) list.push(candidate);
        pending.set(from, list);
      }
    };

    // I joined later (or I am re-dialling): send an offer
    const callPeer = async (remoteId) => {
      if (!active || peers.has(remoteId)) return;
      const pc = createPeer(remoteId, true);
      try {
        if (!localStreamRef.current) {
          // No camera/mic available: still receive their video and audio
          pc.addTransceiver('audio', { direction: 'recvonly' });
          pc.addTransceiver('video', { direction: 'recvonly' });
        }
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        if (!active || peers.get(remoteId) !== pc) return; // left in the meantime
        socket.emit('offer', { to: remoteId, sdp: toPlainSdp(pc.localDescription) });
      } catch (err) {
        console.error('[webrtc] callPeer failed:', err);
        if (peers.get(remoteId) === pc) removePeer(remoteId);
      }
    };

    // Someone who joined after me (or who is re-dialling) sent an offer
    const handleOffer = async ({ from, sdp }) => {
      if (callers.has(from)) return; // I am the caller for this person, ignore their offer
      if (peers.has(from)) removePeer(from); // stale connection, start clean
      const pc = createPeer(from, false);
      try {
        await pc.setRemoteDescription(sdp);
        await flushCandidates(from, pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (!active || peers.get(from) !== pc) return;
        socket.emit('answer', { to: from, sdp: toPlainSdp(pc.localDescription) });
      } catch (err) {
        console.error('[webrtc] handleOffer failed:', err);
        if (peers.get(from) === pc) removePeer(from);
      }
    };

    // The person I called answered
    const handleAnswer = async ({ from, sdp }) => {
      const pc = peers.get(from);
      if (!pc || pc.signalingState !== 'have-local-offer') return;
      try {
        await pc.setRemoteDescription(sdp);
        await flushCandidates(from, pc);
      } catch (err) {
        console.error('[webrtc] handleAnswer failed:', err);
        if (peers.get(from) === pc) removePeer(from);
      }
    };

    const onExistingUsers = (users) => users.forEach((u) => callPeer(u.socketId));
    const onUserLeft = (user) => forgetPeer(user.socketId);

    socket.on('existing-users', onExistingUsers);
    socket.on('user-left', onUserLeft);
    socket.on('offer', handleOffer);
    socket.on('answer', handleAnswer);
    socket.on('ice-candidate', handleIceCandidate);
    socket.on('disconnect', closeAll); // after a reconnect we join again and call everyone again

    return () => {
      active = false;
      socket.off('existing-users', onExistingUsers);
      socket.off('user-left', onUserLeft);
      socket.off('offer', handleOffer);
      socket.off('answer', handleAnswer);
      socket.off('ice-candidate', handleIceCandidate);
      socket.off('disconnect', closeAll);
      closeAll();
      pending.clear();
      if (import.meta.env.DEV && window.__peers === peers) delete window.__peers;
    };
  }, [enabled]);

  return { remoteStreams, peerStates };
}
