import { useEffect, useRef, useState } from 'react';
import { connectSocket } from '../socket/socket.js';
import { createPeerConnection, toPlainSdp } from '../lib/webrtc.js';

// Rule: the person who JOINS LATER calls everyone who is already in the room.
//   joiner  -> 'existing-users' -> createOffer  -> 'offer'  -> existing user
//   existing user               -> createAnswer -> 'answer' -> joiner
// Both sides then trickle their network addresses to each other as 'ice-candidate' events.
// A candidate can arrive before the remote description is set, so those are queued.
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
    const pending = new Map(); // socketId -> candidates that arrived too early

    const removePeer = (id) => {
      pending.delete(id);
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

    const closeAll = () => Array.from(peers.keys()).forEach(removePeer);

    const createPeer = (remoteId) => {
      const pc = createPeerConnection();
      peers.set(remoteId, pc);

      // Send my camera/mic to this person
      const stream = localStreamRef.current;
      if (stream) stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      // Their camera/mic arrives here (once for audio, once for video, same MediaStream)
      pc.ontrack = (event) => {
        const remoteStream = event.streams[0];
        if (active && remoteStream) {
          setRemoteStreams((prev) => ({ ...prev, [remoteId]: remoteStream }));
        }
      };

      // Send each network address the browser finds to the other person (trickle ICE)
      pc.onicecandidate = (event) => {
        if (!active || !event.candidate) return; // null = finished gathering
        socket.emit('ice-candidate', { to: remoteId, candidate: event.candidate.toJSON() });
      };

      pc.onconnectionstatechange = () => {
        console.log(`[webrtc] ${remoteId}: ${pc.connectionState}`);
        if (active) setPeerStates((prev) => ({ ...prev, [remoteId]: pc.connectionState }));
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

    // I joined later: send an offer to someone who was already here
    const callPeer = async (remoteId) => {
      if (peers.has(remoteId)) return;
      const pc = createPeer(remoteId);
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
        removePeer(remoteId);
      }
    };

    // Someone who joined after me sent an offer
    const handleOffer = async ({ from, sdp }) => {
      if (peers.has(from)) removePeer(from); // stale connection, start clean
      const pc = createPeer(from);
      try {
        await pc.setRemoteDescription(sdp);
        await flushCandidates(from, pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (!active || peers.get(from) !== pc) return;
        socket.emit('answer', { to: from, sdp: toPlainSdp(pc.localDescription) });
      } catch (err) {
        console.error('[webrtc] handleOffer failed:', err);
        removePeer(from);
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
        removePeer(from);
      }
    };

    const onExistingUsers = (users) => users.forEach((u) => callPeer(u.socketId));
    const onUserLeft = (user) => removePeer(user.socketId);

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
    };
  }, [enabled]);

  return { remoteStreams, peerStates };
}
