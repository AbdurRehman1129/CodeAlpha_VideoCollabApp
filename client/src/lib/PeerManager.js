import { createPeerConnection, toPlainSdp } from './webrtc.js';

const MAX_RETRIES = 3; // how many times we re-dial a broken connection
const CONNECT_TIMEOUT_MS = 15000; // a call must connect within this time
const DISCONNECT_GRACE_MS = 5000; // 'disconnected' often heals itself, wait a bit first
const FAILED_RETRY_DELAY_MS = 1000;

// In a mesh you upload your video once PER PERSON, so the more people in the room, the
// less bitrate each connection gets (bits per second, by number of connections).
// Data channel (Phase 21): one reliable, ordered channel per connection, used for file
// transfer later. The CALLER creates it, the other side receives it in ondatachannel.
const DATA_CHANNEL_LABEL = 'data';
const DATA_LOW_WATER_MARK = 64 * 1024; // 'bufferedamountlow' fires below this (used by Phase 22)

const VIDEO_BITRATE_BY_PEERS = { 1: 1500000, 2: 900000, 3: 600000, 4: 400000 };

// PeerManager owns ALL the WebRTC connections of one person in one room: one
// RTCPeerConnection per remote user, stored in a Map keyed by their socketId.
// It is plain JavaScript (no React), and tells the UI about changes through onChange(peers).
//
// Rule: the person who JOINS LATER calls everyone who is already in the room.
//   joiner  -> 'existing-users' -> createOffer  -> 'offer'  -> existing user
//   existing user               -> createAnswer -> 'answer' -> joiner
// Both sides then trickle their network addresses as 'ice-candidate' events.
// Only the CALLER re-dials a broken connection, so two offers never cross.
//
// onChange receives an array of:
//   { socketId, userId, name, micOn, cameraOn, sharing, stream, state, isCaller, route, channelState }
// channelState: state of the data channel: 'none' | 'connecting' | 'open' | 'closing' | 'closed'
//
// onData({ from, name, data }) is called for every message that arrives on any data channel.
export default class PeerManager {
  constructor({ socket, getLocalStream, iceServers, onChange, onData }) {
    this.socket = socket;
    this.iceServers = iceServers; // STUN + TURN list from the server (Phase 32)
    this.getLocalStream = getLocalStream;
    this.onChange = onChange;
    this.onData = onData || (() => {});
    this.active = true;
    this.screenTrack = null; // while sharing my screen: the track sent instead of the camera

    this.peers = new Map(); // socketId -> { id, pc, stream, state, isCaller }
    this.users = new Map(); // socketId -> { socketId, userId, name } (who is in the room)
    this.pending = new Map(); // socketId -> ICE candidates that arrived too early
    this.timers = new Map(); // socketId -> timeout (connect deadline / grace period)
    this.attempts = new Map(); // socketId -> number of re-dials so far

    this.handlers = {
      'existing-users': (users) => this.onExistingUsers(users),
      'user-joined': (user) => this.onUserJoined(user),
      'user-left': (user) => this.onUserLeft(user),
      'media-state': (payload) => this.onMediaState(payload),
      'user-locks': (payload) => this.onUserLocks(payload),
      offer: (payload) => this.handleOffer(payload),
      answer: (payload) => this.handleAnswer(payload),
      'ice-candidate': (payload) => this.handleIceCandidate(payload),
      // after a reconnect we join the room again and call everyone again
      disconnect: () => this.onSocketDisconnect(),
    };
    Object.entries(this.handlers).forEach(([event, fn]) => socket.on(event, fn));
  }

  // ---------- public ----------

  snapshot() {
    return Array.from(this.peers.values()).map((p) => {
      const user = this.users.get(p.id);
      return {
        socketId: p.id,
        userId: user ? user.userId : null,
        isHost: user ? user.isHost === true : false,
        name: user ? user.name : 'Guest',
        micOn: user ? user.micOn !== false : true,
        cameraOn: user ? user.cameraOn !== false : true,
        sharing: user ? user.sharing === true : false,
        avatar: user ? user.avatar : '',
        micLocked: user ? user.micLocked === true : false,
        camLocked: user ? user.camLocked === true : false,
        stream: p.stream,
        state: p.state,
        isCaller: p.isCaller,
        route: p.route || null, // 'direct' | 'relay' (through the TURN server), once connected
        channelState: p.dc ? p.dc.readyState : 'none',
      };
    });
  }

  // ---------- data channel ----------

  // Send a string or binary message to one person. Returns true if it was handed to the channel.
  sendData(id, data) {
    const entry = this.peers.get(id);
    if (!entry || !entry.dc || entry.dc.readyState !== 'open') return false;
    try {
      entry.dc.send(data);
      return true;
    } catch (err) {
      console.warn(`[datachannel] ${id}: send failed:`, err.message);
      return false;
    }
  }

  // Send to everybody whose channel is open. Returns { sent, total }.
  broadcastData(data) {
    let sent = 0;
    this.peers.forEach((_entry, id) => {
      if (this.sendData(id, data)) sent += 1;
    });
    return { sent, total: this.peers.size };
  }

  // Every data channel that is open right now: [{ socketId, name, channel }]
  getOpenChannels() {
    const result = [];
    this.peers.forEach((entry, id) => {
      if (entry.dc && entry.dc.readyState === 'open') {
        const user = this.users.get(id);
        result.push({ socketId: id, name: user ? user.name : 'Guest', channel: entry.dc });
      }
    });
    return result;
  }

  attachChannel(entry, dc) {
    const { id } = entry;
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = DATA_LOW_WATER_MARK;
    entry.dc = dc;

    const stillCurrent = () => this.active && this.peers.get(id) === entry && entry.dc === dc;

    dc.onopen = () => {
      console.log(`[datachannel] ${id}: open`);
      if (stillCurrent()) this.emit();
    };
    dc.onclose = () => {
      console.log(`[datachannel] ${id}: closed`);
      if (stillCurrent()) this.emit();
    };
    dc.onerror = (event) => {
      const message = (event && event.error && event.error.message) || 'error';
      console.warn(`[datachannel] ${id}:`, message);
    };
    dc.onmessage = (event) => {
      if (!stillCurrent()) return;
      const user = this.users.get(id);
      this.onData({ from: id, name: user ? user.name : 'Guest', data: event.data });
    };
    this.emit();
  }

  destroy() {
    this.active = false; // no more UI updates from here on
    Object.entries(this.handlers).forEach(([event, fn]) => this.socket.off(event, fn));
    this.closeAll();
    this.pending.clear();
    this.users.clear();
  }

  // ---------- socket events ----------

  onExistingUsers(users) {
    users.forEach((u) => this.users.set(u.socketId, u));
    users.forEach((u) => this.callPeer(u.socketId));
  }

  onUserJoined(user) {
    this.users.set(user.socketId, user); // they will send us an offer, remember their name
    this.emit();
  }

  onUserLeft(user) {
    this.users.delete(user.socketId);
    this.forgetPeer(user.socketId);
  }

  // Someone turned their microphone / camera on or off
  // The host locked or unlocked somebody's microphone / camera
  onUserLocks({ socketId, micLocked, camLocked, micOn, cameraOn }) {
    const user = this.users.get(socketId);
    if (!user) return;
    this.users.set(socketId, { ...user, micLocked, camLocked, micOn, cameraOn });
    this.emit();
  }

  onMediaState({ socketId, micOn, cameraOn, sharing }) {
    const user = this.users.get(socketId);
    if (!user) return;
    this.users.set(socketId, { ...user, micOn, cameraOn, sharing: sharing === true });
    this.emit();
  }

  onSocketDisconnect() {
    this.closeAll();
    this.users.clear();
  }

  // ---------- state helpers ----------

  emit() {
    if (this.active) this.onChange(this.snapshot());
  }

  setState(id, state) {
    const entry = this.peers.get(id);
    if (!entry || entry.state === state) return;
    entry.state = state;
    this.emit();
  }

  clearTimer(id) {
    const t = this.timers.get(id);
    if (t) clearTimeout(t);
    this.timers.delete(id);
  }

  setTimer(id, ms, fn) {
    this.clearTimer(id);
    this.timers.set(id, setTimeout(fn, ms));
  }

  removePeer(id) {
    this.clearTimer(id);
    this.pending.delete(id);
    const entry = this.peers.get(id);
    if (entry) {
      entry.pc.ontrack = null;
      entry.pc.ondatachannel = null;
      if (entry.dc) {
        entry.dc.onopen = null;
        entry.dc.onclose = null;
        entry.dc.onerror = null;
        entry.dc.onmessage = null;
        try {
          entry.dc.close();
        } catch {
          /* already closed */
        }
        entry.dc = null;
      }
      entry.pc.onicecandidate = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.close();
      if (entry.stream) entry.stream.getTracks().forEach((t) => t.stop()); // release decoders
      this.peers.delete(id);
      this.applyBandwidthLimits(); // fewer people now, each connection may use more
    }
    this.emit();
  }

  // Remove a peer for good (they left): also forget the retry counter
  forgetPeer(id) {
    this.attempts.delete(id);
    this.removePeer(id);
  }

  closeAll() {
    Array.from(this.peers.keys()).forEach((id) => this.forgetPeer(id));
    this.attempts.clear();
  }

  // ---------- one RTCPeerConnection per remote user ----------

  createPeer(id, isCaller) {
    const pc = createPeerConnection(this.iceServers);
    const entry = { id, pc, stream: null, state: 'new', isCaller, dc: null };
    this.peers.set(id, entry);
    this.emit();

    // Give the connection a deadline
    this.setTimer(id, CONNECT_TIMEOUT_MS, () => {
      if (this.peers.get(id) === entry && pc.connectionState !== 'connected') {
        console.warn(`[webrtc] ${id}: not connected after ${CONNECT_TIMEOUT_MS / 1000}s`);
        this.recoverPeer(id);
      }
    });

    // Data channel. It must exist BEFORE createOffer, so it is part of the offer.
    if (isCaller) {
      this.attachChannel(entry, pc.createDataChannel(DATA_CHANNEL_LABEL, { ordered: true }));
    } else {
      pc.ondatachannel = (event) => {
        if (this.active && this.peers.get(id) === entry) this.attachChannel(entry, event.channel);
      };
    }

    // Send my camera/mic to this person
    // (if I am sharing my screen right now, newcomers get the screen instead of the camera)
    const stream = this.getLocalStream();
    if (stream) {
      stream.getTracks().forEach((track) => {
        const outgoing = track.kind === 'video' && this.screenTrack ? this.screenTrack : track;
        pc.addTrack(outgoing, stream);
      });
    }

    // Their camera/mic arrives here (once for audio, once for video, same MediaStream)
    pc.ontrack = (event) => {
      const remoteStream = event.streams[0];
      if (!this.active || this.peers.get(id) !== entry || !remoteStream) return;
      entry.stream = remoteStream;
      this.emit();
    };

    // Send each network address the browser finds to the other person (trickle ICE)
    pc.onicecandidate = (event) => {
      if (!this.active || this.peers.get(id) !== entry || !event.candidate) return;
      this.socket.emit('ice-candidate', { to: id, candidate: event.candidate.toJSON() });
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      console.log(`[webrtc] ${id}: ${state}`);
      if (!this.active || this.peers.get(id) !== entry) return;
      this.setState(id, state);

      if (state === 'connected') {
        this.clearTimer(id);
        this.attempts.delete(id); // healthy again
        this.logSelectedPath(pc, id);
        this.applyBandwidthLimits();
      } else if (state === 'disconnected') {
        // Often temporary (Wi-Fi hiccup). Give it a few seconds before re-dialling.
        this.setTimer(id, DISCONNECT_GRACE_MS, () => this.recoverPeer(id));
      } else if (state === 'failed') {
        this.setTimer(id, FAILED_RETRY_DELAY_MS, () => this.recoverPeer(id));
      }
    };

    return entry;
  }

  // Re-dial a connection that failed or never connected. Only the caller does this.
  recoverPeer(id) {
    const entry = this.peers.get(id);
    if (!this.active || !entry || !entry.isCaller || entry.pc.connectionState === 'connected') {
      return;
    }
    const n = (this.attempts.get(id) || 0) + 1;
    if (n > MAX_RETRIES) {
      console.warn(`[webrtc] ${id}: giving up after ${MAX_RETRIES} attempts`);
      this.setState(id, 'failed');
      return;
    }
    this.attempts.set(id, n);
    console.warn(`[webrtc] ${id}: re-dialling (attempt ${n}/${MAX_RETRIES})`);
    this.removePeer(id);
    this.callPeer(id);
  }

  // Send a different video to everybody: the screen (pass its track), or back to the
  // camera (pass null). replaceTrack swaps the picture without any new negotiation.
  async setOutgoingVideo(track) {
    this.screenTrack = track || null;
    const stream = this.getLocalStream();
    const camera = stream ? stream.getVideoTracks()[0] || null : null;
    const next = track || camera;

    await Promise.all(
      Array.from(this.peers.entries()).map(async ([id, { pc }]) => {
        const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
        if (!sender) return; // this connection has no video to replace (no camera)
        try {
          await sender.replaceTrack(next);
        } catch (err) {
          console.warn(`[webrtc] ${id}: replaceTrack failed:`, err.message);
        }
      })
    );
    this.applyBandwidthLimits();
  }

  // Cap the video upload of every connection according to how many people are in the call
  applyBandwidthLimits() {
    const count = this.peers.size;
    if (count === 0) return;
    const maxBitrate = VIDEO_BITRATE_BY_PEERS[Math.min(count, 4)];

    this.peers.forEach(({ pc }) => {
      if (typeof pc.getSenders !== 'function') return;
      pc.getSenders().forEach((sender) => {
        if (!sender.track || sender.track.kind !== 'video') return;
        try {
          const params = sender.getParameters();
          if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
          if (params.encodings[0].maxBitrate === maxBitrate) return;
          params.encodings[0].maxBitrate = maxBitrate;
          sender.setParameters(params).catch((err) => {
            console.warn('[webrtc] setParameters failed:', err.message);
          });
        } catch (err) {
          console.warn('[webrtc] could not limit bitrate:', err.message);
        }
      });
    });
  }

  // Which network path did the browser pick? host = same network, srflx = through STUN,
  // relay = through a TURN server.
  async logSelectedPath(pc, id) {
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
        const types = [local && local.candidateType, remote && remote.candidateType];
        console.log(`[webrtc] ${id}: media path ${types[0]} <-> ${types[1]}`);
        // 'relay' on either side means the media goes through the TURN server
        const entry = this.peers.get(id);
        if (entry && entry.pc === pc) {
          entry.route = types.includes('relay') ? 'relay' : 'direct';
          this.emit();
        }
      }
    } catch {
      /* stats are only for debugging */
    }
  }

  // ---------- signaling ----------

  // I joined later (or I am re-dialling): send an offer
  async callPeer(id) {
    if (!this.active || this.peers.has(id)) return;
    const entry = this.createPeer(id, true);
    const { pc } = entry;
    try {
      if (!this.getLocalStream()) {
        // No camera/mic available: still receive their video and audio
        pc.addTransceiver('audio', { direction: 'recvonly' });
        pc.addTransceiver('video', { direction: 'recvonly' });
      }
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (!this.active || this.peers.get(id) !== entry) return; // left in the meantime
      this.socket.emit('offer', { to: id, sdp: toPlainSdp(pc.localDescription) });
    } catch (err) {
      console.error('[webrtc] callPeer failed:', err);
      if (this.peers.get(id) === entry) this.removePeer(id);
    }
  }

  // Someone who joined after me (or who is re-dialling) sent an offer
  async handleOffer({ from, sdp }) {
    const existing = this.peers.get(from);
    if (existing && existing.isCaller) return; // I am the caller for this person, ignore
    if (existing) this.removePeer(from); // stale connection, start clean

    const entry = this.createPeer(from, false);
    const { pc } = entry;
    try {
      await pc.setRemoteDescription(sdp);
      await this.flushCandidates(from, pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (!this.active || this.peers.get(from) !== entry) return;
      this.socket.emit('answer', { to: from, sdp: toPlainSdp(pc.localDescription) });
    } catch (err) {
      console.error('[webrtc] handleOffer failed:', err);
      if (this.peers.get(from) === entry) this.removePeer(from);
    }
  }

  // The person I called answered
  async handleAnswer({ from, sdp }) {
    const entry = this.peers.get(from);
    if (!entry || entry.pc.signalingState !== 'have-local-offer') return;
    try {
      await entry.pc.setRemoteDescription(sdp);
      await this.flushCandidates(from, entry.pc);
    } catch (err) {
      console.error('[webrtc] handleAnswer failed:', err);
      if (this.peers.get(from) === entry) this.removePeer(from);
    }
  }

  async handleIceCandidate({ from, candidate }) {
    const entry = this.peers.get(from);
    if (entry && entry.pc.remoteDescription) {
      try {
        await entry.pc.addIceCandidate(candidate);
      } catch (err) {
        console.warn('[webrtc] addIceCandidate failed:', err.message);
      }
    } else {
      // Remote description not set yet: keep it for later
      const list = this.pending.get(from) || [];
      if (list.length < 100) list.push(candidate);
      this.pending.set(from, list);
    }
  }

  async flushCandidates(id, pc) {
    const list = this.pending.get(id) || [];
    this.pending.delete(id);
    for (const candidate of list) {
      try {
        await pc.addIceCandidate(candidate);
      } catch (err) {
        console.warn('[webrtc] addIceCandidate (queued) failed:', err.message);
      }
    }
  }
}
