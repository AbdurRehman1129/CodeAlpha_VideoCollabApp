import ThemeToggle from '../components/ThemeToggle.jsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import api from '../api/axios.js';
import { useAuth } from '../context/AuthContext.jsx';
import useRoomSocket from '../hooks/useRoomSocket.js';
import MeetingTimer, { useMeetingTimer } from '../components/MeetingTimer.jsx';
import useHostLocks from '../hooks/useHostLocks.js';
import useMedia from '../hooks/useMedia.js';
import usePeers from '../hooks/usePeers.js';
import useScreenShare from '../hooks/useScreenShare.js';
import useChat from '../hooks/useChat.js';
import useFileTransfer from '../hooks/useFileTransfer.js';
import useWhiteboardSocket from '../hooks/useWhiteboardSocket.js';
import useRoomKey from '../hooks/useRoomKey.js';
import useIceServers from '../hooks/useIceServers.js';
import useJoinRequests from '../hooks/useJoinRequests.js';
import useLeaveOnUnload from '../hooks/useLeaveOnUnload.js';
import usePersistentState from '../hooks/usePersistentState.js';
import { getSocket } from '../socket/socket.js';
import VideoTile from '../components/VideoTile.jsx';
import Controls from '../components/Controls.jsx';
import VideoGrid from '../components/VideoGrid.jsx';
import ChatPanel from '../components/ChatPanel.jsx';
import FilePanel from '../components/FilePanel.jsx';
import Whiteboard from '../components/Whiteboard.jsx';
import JoinRequests from '../components/JoinRequests.jsx';
import PreJoin from '../components/PreJoin.jsx';
import { describeConnectionState, isBusyState } from '../lib/webrtc.js';

const initial = (name = '?') => name.trim().charAt(0).toUpperCase() || '?';

export default function Room() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const creating = !!useLocation().state?.creating; // I just pressed "Start Meeting"
  const { user } = useAuth();

  const [room, setRoom] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [ended, setEnded] = useState(false); // this session was replaced by a newer one
  const [speakerOn, setSpeakerOn] = usePersistentState('vc:speakerOn', true);
  // Side panel: 'people' | 'chat' | null. The participants list is open by default on big
  // screens, closed on phones. Only one panel is open at a time.
  const [sidePanel, setSidePanel] = useState(() => (window.innerWidth >= 900 ? 'people' : null));
  const togglePanel = (name) => setSidePanel((cur) => (cur === name ? null : name));
  const [ready, setReady] = useState(false); // pressed "Join" on the pre-join screen
  const [boardOpen, setBoardOpen] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false); // host: "end for everyone" dialog
  const [ending, setEnding] = useState(false);
  const [endError, setEndError] = useState('');
  const [selectedId, setSelectedId] = useState(null); // host: the tile whose controls are open
  const [toast, setToast] = useState(''); // short message at the top of the call
  const hasJoinedRef = useRef(false); // true once the server has let me in
  const isHost = !!room && !!room.host && String(room.host.id) === String(user.id);

  // 1) Check through the REST API that the room exists
  useEffect(() => {
    setLoading(true);
    setError('');
    setRoom(null);
    api
      .get(`/rooms/${roomId}`)
      .then((res) => setRoom(res.data.room))
      .catch((err) => setError(err.response?.data?.message || 'Could not load the room'))
      .finally(() => setLoading(false));
  }, [roomId]);

  // 2) Get the camera and microphone
  const {
    stream: localStream,
    error: mediaError,
    warning: mediaWarning,
    loading: mediaLoading,
    retry: retryMedia,
    micOn,
    cameraOn,
    toggleMic,
    toggleCamera,
    setMic,
    setCamera,
    hasAudio,
    hasVideo,
    devices,
    activeMicId,
    activeCamId,
    speakerId,
    setMicId,
    setCamId,
    setSpeakerId,
  } = useMedia(!!room && !ended);

  // 3) Join the room only after the camera/mic question is settled (stream ready, or failed),
  //    so our tracks exist before any WebRTC offer/answer is created.
  const mediaSettled = !mediaLoading && (!!localStream || !!mediaError);
  // 3b) ... and after the STUN/TURN list is loaded from the server (Phase 32)
  const { ready: iceReady, iceServers } = useIceServers(!!room && !ended);
  const socketEnabled = !!room && ready && mediaSettled && iceReady && !ended;

  // usePeers must come BEFORE useRoomSocket (its listeners must exist before we join)
  const { peers, setOutgoingVideo, onData, getOpenChannels } = usePeers(
    localStream,
    socketEnabled,
    iceServers
  );

  // Is somebody else presenting right now? (only one sharer at a time)
  const remoteSharer = peers.find((p) => p.sharing) || null;

  // Screen sharing (laptops): swaps the picture we send to everybody
  const {
    supported: canShareScreen,
    sharing,
    screenStream,
    error: shareError,
    toggle: toggleScreenShare,
    stop: stopScreenShare,
  } = useScreenShare({
    localStream,
    setOutgoingVideo,
    enabled: socketEnabled,
    blockedBy: remoteSharer ? remoteSharer.name : null,
  });
  // Short message, disappears by itself
  const showToast = useCallback((text) => {
    setToast(text);
    setTimeout(() => setToast((cur) => (cur === text ? '' : cur)), 4000);
  }, []);

  // Locked by the host? Then it is switched off and stays off until the host allows it.
  // After unlocking it stays off until I switch it on myself.
  const locks = useHostLocks(socketEnabled, showToast);
  useEffect(() => {
    if (locks.mic && micOn) setMic(false);
    if (locks.camera && cameraOn) setCamera(false);
  }, [locks, micOn, cameraOn, setMic, setCamera]);

  const timer = useMeetingTimer(socketEnabled);

  const {
    participants,
    status,
    error: socketError,
    offline,
    endedBy,
  } = useRoomSocket(roomId, socketEnabled);

  // Host: people waiting to be let in
  const joinRequests = useJoinRequests(socketEnabled && isHost);

  // Host: lock / unlock somebody's mic or camera, or remove them
  const hostAct = (peer, action) => {
    const socket = getSocket();
    if (!socket || !socket.connected) return showToast('You are offline right now');
    const done = {
      mute: `${peer.name} was muted`,
      unmute: `${peer.name} can unmute now`,
      'camera-off': `${peer.name}'s camera was turned off`,
      'camera-on': `${peer.name} can use the camera now`,
      remove: `${peer.name} was removed`,
    };
    socket.emit('host-control', { to: peer.socketId, action }, (res) => {
      showToast(res && res.ok ? done[action] : (res && res.message) || 'Could not do that');
    });
    setSelectedId(null);
  };

  // The open tile controls close by themselves, and when that person leaves
  useEffect(() => {
    if (!selectedId) return undefined;
    const t = setTimeout(() => setSelectedId(null), 8000);
    return () => clearTimeout(t);
  }, [selectedId]);
  useEffect(() => {
    if (selectedId && !peers.some((p) => p.socketId === selectedId)) setSelectedId(null);
  }, [peers, selectedId]);

  // Text chat (listens even while the panel is closed, for the unread badge)
  // The room's encryption key comes from the invite link (#key=...), never from the server
  const { key: roomKey, status: keyStatus, setKeyFromInput } = useRoomKey(roomId);
  const { messages, unread, send: sendChat } = useChat(socketEnabled, sidePanel === 'chat', roomKey);

  // Whiteboard strokes from the others (listens even while the board is closed)
  const {
    sendDraw,
    subscribeDraw,
    sendClear,
    subscribeClear,
    subscribeHistory,
    sendUndo,
    subscribeUndo,
    board,
    claimBoard,
    releaseBoard,
    setParticipantsCanDraw,
  } = useWhiteboardSocket(socketEnabled);
  // A dot on the pencil button when somebody draws while my board is closed
  const [boardActivity, setBoardActivity] = useState(false);
  const boardOpenRef = useRef(false);
  boardOpenRef.current = boardOpen;
  useEffect(
    () =>
      subscribeDraw(() => {
        if (!boardOpenRef.current) setBoardActivity(true);
      }),
    [subscribeDraw]
  );
  // ... and when I join a room that already has a drawing
  useEffect(
    () =>
      subscribeHistory((message) => {
        if (!boardOpenRef.current && message.strokes.length > 0) setBoardActivity(true);
      }),
    [subscribeHistory]
  );
  useEffect(() => {
    if (boardOpen) setBoardActivity(false);
  }, [boardOpen]);

  // File sharing over the data channels
  const files = useFileTransfer({
    enabled: socketEnabled,
    getOpenChannels,
    onData,
    peers,
    roomKey,
  });
  // Badge on the Files button: files arriving now + finished files not looked at yet
  const newFileCount = files.incoming.filter(
    (f) => f.status === 'receiving' || (f.status === 'done' && !f.seen)
  ).length;
  const hasUnseenFiles = files.incoming.some((f) => f.status === 'done' && !f.seen);
  const { markSeen } = files;
  useEffect(() => {
    if (sidePanel === 'files' && hasUnseenFiles) markSeen();
  }, [sidePanel, hasUnseenFiles, markSeen]);

  // Leave at once when the tab is closed (phones included)
  useLeaveOnUnload(socketEnabled);

  // Same account joined from another tab/device, or the host ended the meeting:
  // stop camera, mic and connections here
  useEffect(() => {
    if (status === 'replaced' || status === 'ended' || status === 'removed') setEnded(true);
  }, [status]);

  // Host: delete the room for everybody (the server then tells every participant)
  const endForEveryone = () => {
    const socket = getSocket();
    if (!socket || !socket.connected) {
      setEndError('You are offline right now. Try again when the connection is back.');
      return;
    }
    setEnding(true);
    setEndError('');
    socket.emit('end-room', (res) => {
      setEnding(false);
      if (res && res.ok) {
        setConfirmEnd(false);
      } else {
        setEndError((res && res.message) || 'Could not end the meeting');
      }
    });
  };

  // Tell everyone whether my mic/camera are on (also sent again after every (re)join)
  const sendMicOn = micOn && hasAudio && !locks.mic;
  const sendCameraOn = cameraOn && hasVideo && !locks.camera;
  useEffect(() => {
    if (status !== 'joined') return;
    const socket = getSocket();
    if (socket && socket.connected) {
      socket.emit('media-state', { micOn: sendMicOn, cameraOn: sendCameraOn, sharing });
    }
  }, [status, sendMicOn, sendCameraOn, sharing]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard not available, ignore */
    }
  };

  if (loading) return <div className="center-screen">Loading room...</div>;

  if (error && !room) {
    return (
      <div className="center-screen">
        <div className="card">
          <h1>Room unavailable</h1>
          <div className="error">{error}</div>
          <button onClick={() => navigate('/', { replace: true })}>Back to lobby</button>
        </div>
      </div>
    );
  }

  // Before joining: check the camera and microphone, choose devices (like Meet / Zoom)
  if (room && !ready && !ended) {
    return (
      <PreJoin
        room={room}
        user={user}
        creating={creating}
        stream={localStream}
        loading={mediaLoading}
        error={mediaError}
        warning={mediaWarning}
        retry={retryMedia}
        micOn={micOn}
        cameraOn={cameraOn}
        toggleMic={toggleMic}
        toggleCamera={toggleCamera}
        devices={devices}
        micId={activeMicId}
        camId={activeCamId}
        speakerId={speakerId}
        setMicId={setMicId}
        setCamId={setCamId}
        setSpeakerId={setSpeakerId}
        onJoin={() => setReady(true)}
        onCancel={() => navigate('/', { replace: true })}
      />
    );
  }

  if (status === 'waiting') {
    return (
      <div className="center-screen">
        <div className="card end-card">
          <span className="spinner big" aria-hidden="true" />
          <h1>Waiting for the host</h1>
          <p className="muted">
            {room.host?.name ? `${room.host.name} will` : 'The host will'} let you in soon. You can
            leave this page open.
          </p>
          <button className="secondary" onClick={() => navigate('/', { replace: true })}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  if (status === 'denied') {
    return (
      <div className="center-screen">
        <div className="card end-card">
          <h1>Request declined</h1>
          <p className="muted">The host did not let you into this meeting.</p>
          <button onClick={() => navigate('/', { replace: true })}>Back to lobby</button>
        </div>
      </div>
    );
  }

  if (status === 'ended') {
    return (
      <div className="center-screen">
        <div className="card end-card">
          <div className="end-icon" aria-hidden="true">✓</div>
          <h1>Meeting ended</h1>
          <p className="muted">
            {endedBy ? `${endedBy} ended this meeting for everyone.` : 'The host ended this meeting.'}{' '}
            The room ID no longer works.
          </p>
          <button onClick={() => navigate('/', { replace: true })}>Back to lobby</button>
        </div>
      </div>
    );
  }

  if (status === 'removed') {
    return (
      <div className="center-screen">
        <div className="card end-card">
          <h1>You were removed</h1>
          <p className="muted">
            {endedBy || 'The host'} removed you from this meeting. To come back, the host has to let
            you in again.
          </p>
          <button onClick={() => window.location.reload()}>Ask to join again</button>
          <button className="secondary" onClick={() => navigate('/', { replace: true })}>
            Back to lobby
          </button>
        </div>
      </div>
    );
  }

  if (ended || status === 'replaced') {
    return (
      <div className="center-screen">
        <div className="card">
          <h1>Session ended</h1>
          <div className="error">
            You joined this room from another tab or device, so this session was closed.
          </div>
          <button onClick={() => navigate('/', { replace: true })}>Back to lobby</button>
        </div>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="center-screen">
        <div className="card">
          <h1>Cannot join this room</h1>
          <div className="error">{socketError}</div>
          <button onClick={() => navigate('/', { replace: true })}>Back to lobby</button>
        </div>
      </div>
    );
  }

  // Forget the "creating" flag once inside, so a refresh says "Joining..."
  if (status === 'joined' && creating) window.history.replaceState({ ...window.history.state, usr: null }, '');

  // Do not show the meeting before the server has let me in, otherwise a new person sees it
  // for a moment before the waiting screen. (A later reconnect keeps the meeting on screen.)
  if (status === 'joined') hasJoinedRef.current = true;
  if (!hasJoinedRef.current) {
    return (
      <div className="center-screen">
        <div className="card end-card" role="status">
          <span className="spinner big" aria-hidden="true" />
          <h1>{creating ? 'Creating Meeting...' : 'Joining...'}</h1>
          <p className="muted">
            {offline
              ? 'Cannot reach the server. Trying again...'
              : mediaLoading
                ? 'Allow the camera and microphone to continue.'
                : 'Please wait a moment.'}
          </p>
          <button className="secondary" onClick={() => navigate('/', { replace: true })}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  const total = participants.length + 1;

  const visiblePeers = peers.filter((p) => p.stream);

  return (
    <div className="room-page">
      <header className="room-header">
        <div>
          <strong>
            <span className="hide-mobile">Room: </span>
            {room.roomId}
          </strong>
          <span className="muted small-text hide-mobile"> · hosted by {room.host?.name}</span>
        </div>
        <div className="room-actions">
          <ThemeToggle />
          <MeetingTimer timer={timer} />
          <span className={`status-pill ${status === 'joined' ? 'ok' : 'wait'}`}>
            {status === 'joined' ? 'Connected' : 'Connecting...'}
          </span>
          <button className="secondary small-btn" onClick={() => togglePanel('people')}>
            People ({total})
          </button>
          <button className="secondary small-btn chat-toggle" onClick={() => togglePanel('chat')}>
            Chat
            {unread > 0 && sidePanel !== 'chat' && (
              <span className="unread-badge" aria-label={`${unread} unread messages`}>
                {unread > 9 ? '9+' : unread}
              </span>
            )}
          </button>
          <button className="secondary small-btn chat-toggle" onClick={() => togglePanel('files')}>
            Files
            {newFileCount > 0 && sidePanel !== 'files' && (
              <span className="unread-badge" aria-label={`${newFileCount} new files`}>
                {newFileCount}
              </span>
            )}
          </button>
          <button className="secondary small-btn" onClick={copyLink}>
            {copied ? 'Copied!' : 'Copy link'}
          </button>
        </div>
      </header>

      <div className="room-body">
        <main className="room-main">
          {mediaLoading && <p className="muted center-note">Requesting camera and microphone...</p>}

          {mediaError && (
            <div className="card media-error">
              <h1>Camera / microphone problem</h1>
              <div className="error">{mediaError}</div>
              <button onClick={retryMedia}>Try again</button>
            </div>
          )}

          {!mediaError && localStream && (
            <>
              {mediaWarning && <div className="warning">{mediaWarning}</div>}
              {offline && (
                <div className="warning" role="status">
                  Connection lost. Trying to reconnect... you will be put back in the room
                  automatically.
                </div>
              )}
              {shareError && <div className="warning">{shareError}</div>}

              {sharing && (
                <div className="share-banner mine" role="status">
                  <span className="share-dot" />
                  <span className="share-text">You are sharing your screen with everyone</span>
                  <button className="small-btn share-stop" onClick={stopScreenShare}>
                    Stop sharing
                  </button>
                </div>
              )}
              {!sharing && remoteSharer && (
                <div className="share-banner" role="status">
                  <span className="share-dot" />
                  <span className="share-text">{remoteSharer.name} is sharing their screen</span>
                </div>
              )}

              {/* The whiteboard covers the video area but the videos stay mounted underneath,
                  so everybody's audio keeps playing while the board is open */}
              <div className="room-stage">
              <VideoGrid count={1 + visiblePeers.length}>
                <VideoTile
                  stream={screenStream || localStream}
                  name={user.name}
                  avatar={user.avatar}
                  isLocal
                  micOn={micOn}
                  cameraOn={cameraOn}
                  sharing={sharing}
                  mirror={!sharing}
                  isHost={isHost}
                />
                {visiblePeers.map((p) => (
                  <VideoTile
                    key={p.socketId}
                    stream={p.stream}
                    name={p.name}
                    avatar={p.avatar}
                    speakerId={speakerId}
                    status={describeConnectionState(p.state)}
                    busy={isBusyState(p.state)}
                    micOn={p.micOn}
                    cameraOn={p.cameraOn}
                    speakerOn={speakerOn}
                    sharing={p.sharing}
                    isHost={p.isHost}
                    controllable={isHost && !p.isHost}
                    selected={selectedId === p.socketId}
                    onSelect={() => setSelectedId((cur) => (cur === p.socketId ? null : p.socketId))}
                    micLocked={p.micLocked}
                    camLocked={p.camLocked}
                    onMicAction={() => hostAct(p, p.micLocked ? 'unmute' : 'mute')}
                    onCameraAction={() => hostAct(p, p.camLocked ? 'camera-on' : 'camera-off')}
                    onRemove={() => hostAct(p, 'remove')}
                  />
                ))}
              </VideoGrid>
              <Whiteboard
                open={boardOpen}
                onClose={() => setBoardOpen(false)}
                sendDraw={sendDraw}
                subscribeDraw={subscribeDraw}
                sendClear={sendClear}
                subscribeClear={subscribeClear}
                subscribeHistory={subscribeHistory}
                sendUndo={sendUndo}
                subscribeUndo={subscribeUndo}
                board={board}
                isHost={isHost}
                claimBoard={claimBoard}
                releaseBoard={releaseBoard}
                setParticipantsCanDraw={setParticipantsCanDraw}
              />
              </div>

              <Controls
                micOn={micOn}
                cameraOn={cameraOn}
                speakerOn={speakerOn}
                hasAudio={hasAudio}
                hasVideo={hasVideo}
                onToggleMic={() => !locks.mic && toggleMic()}
                onToggleCamera={() => !locks.camera && toggleCamera()}
                micLocked={locks.mic}
                camLocked={locks.camera}
                onToggleSpeaker={() => setSpeakerOn((on) => !on)}
                showShare={canShareScreen}
                sharing={sharing}
                shareBlockedBy={remoteSharer ? remoteSharer.name : null}
                onToggleShare={toggleScreenShare}
                boardOpen={boardOpen}
                boardActivity={boardActivity}
                onToggleBoard={() => setBoardOpen((open) => !open)}
                onLeave={() => navigate('/', { replace: true })}
                isHost={isHost}
                onEndForAll={() => {
                  setEndError('');
                  setConfirmEnd(true);
                }}
              />
            </>
          )}
        </main>

        {isHost && (
          <JoinRequests requests={joinRequests.requests} onAdmit={joinRequests.admit} onDeny={joinRequests.deny} />
        )}

        {toast && (
          <div className="toast" role="status">
            {toast}
          </div>
        )}

        {confirmEnd && (
          <div className="modal-backdrop" role="presentation" onClick={() => !ending && setConfirmEnd(false)}>
            <div
              className="modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="end-title"
              onClick={(e) => e.stopPropagation()}
            >
              <h2 id="end-title">End meeting for everyone?</h2>
              <p className="muted">
                Everyone is removed and this room ID stops working. Nobody can join it again.
              </p>
              {endError && <div className="error">{endError}</div>}
              <div className="modal-actions">
                <button className="secondary small-btn" onClick={() => setConfirmEnd(false)} disabled={ending}>
                  Cancel
                </button>
                <button className="danger small-btn" onClick={endForEveryone} disabled={ending}>
                  {ending ? 'Ending...' : 'End for everyone'}
                </button>
              </div>
            </div>
          </div>
        )}

        <ChatPanel
          open={sidePanel === 'chat'}
          messages={messages}
          onSend={sendChat}
          onClose={() => setSidePanel(null)}
          keyStatus={keyStatus}
          onSetKey={setKeyFromInput}
          labelFor={(m) => m.name}
        />

        <FilePanel
          open={sidePanel === 'files'}
          onClose={() => setSidePanel(null)}
          outgoing={files.outgoing}
          incoming={files.incoming}
          recipients={peers
            .filter((p) => p.channelState === 'open')
            .map((p) => ({
              id: p.socketId,
              label: p.name,
            }))}
          onSend={files.sendFiles}
          onCancel={files.cancel}
          onClear={files.clearFinished}
        />

        <aside className={`participants-panel ${sidePanel === 'people' ? 'open' : ''}`}>
          <h3>Participants ({total})</h3>
          <ul className="participants-list">
            <li className="participant">
              <span className="avatar">
                    {user.avatar ? <img className="avatar-img" src={user.avatar} alt="" /> : initial(user.name)}
                  </span>
              <span className="p-name">
                {user.name} <em>(You)</em>
              </span>
              {isHost && <span className="tag host-tag">Host</span>}
            </li>
            {participants.map((p) => {
              const route = (peers.find((x) => x.socketId === p.socketId) || {}).route;
              return (
                <li className="participant" key={p.socketId}>
                  <span className="avatar">
                    {p.avatar ? <img className="avatar-img" src={p.avatar} alt="" /> : initial(p.name)}
                  </span>
                  <span className="p-name">{p.name}</span>
                  {p.isHost && <span className="tag host-tag">Host</span>}
                  {route && (
                    <span
                      className={`tag route-${route}`}
                      title={route === 'relay' ? 'Media goes through the TURN relay server' : 'Direct connection'}
                    >
                      {route}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </aside>
      </div>
    </div>
  );
}
