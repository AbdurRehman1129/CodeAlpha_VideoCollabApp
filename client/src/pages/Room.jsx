import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import api from '../api/axios.js';
import { useAuth } from '../context/AuthContext.jsx';
import useRoomSocket from '../hooks/useRoomSocket.js';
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
import { describeConnectionState, forceRelay, isBusyState } from '../lib/webrtc.js';

const initial = (name = '?') => name.trim().charAt(0).toUpperCase() || '?';
const shortId = (id) => (id ? `#${id.slice(-4)}` : '');

export default function Room() {
  const { roomId } = useParams();
  const navigate = useNavigate();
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
  const [boardOpen, setBoardOpen] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false); // host: "end for everyone" dialog
  const [ending, setEnding] = useState(false);
  const [endError, setEndError] = useState('');
  const [selectedId, setSelectedId] = useState(null); // host: the tile whose controls are open
  const [toast, setToast] = useState(''); // short message at the top of the call
  const [hostAsk, setHostAsk] = useState(null); // { action, by }: the host asks me to unmute / start camera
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
  } = useMedia(!!room && !ended);

  // 3) Join the room only after the camera/mic question is settled (stream ready, or failed),
  //    so our tracks exist before any WebRTC offer/answer is created.
  const mediaSettled = !mediaLoading && (!!localStream || !!mediaError);
  // 3b) ... and after the STUN/TURN list is loaded from the server (Phase 32)
  const { ready: iceReady, iceServers, hasTurn } = useIceServers(!!room && !ended);
  const socketEnabled = !!room && mediaSettled && iceReady && !ended;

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
  const {
    participants,
    status,
    error: socketError,
    mySocketId,
    offline,
    endedBy,
  } = useRoomSocket(roomId, socketEnabled);

  // Host: people waiting to be let in
  const joinRequests = useJoinRequests(socketEnabled && isHost);

  // Short message, disappears by itself
  const showToast = useCallback((text) => {
    setToast(text);
    setTimeout(() => setToast((cur) => (cur === text ? '' : cur)), 4000);
  }, []);

  // The host controls my microphone / camera
  useEffect(() => {
    if (!socketEnabled || status !== 'joined') return undefined;
    const socket = getSocket();
    if (!socket) return undefined;
    const onHostControl = ({ action, by }) => {
      if (action === 'mute') {
        setMic(false);
        showToast(`${by} muted your microphone`);
      } else if (action === 'camera-off') {
        setCamera(false);
        showToast(`${by} turned off your camera`);
      } else if (action === 'ask-unmute' || action === 'ask-camera-on') {
        setHostAsk({ action, by }); // only a request: it is my decision
      }
    };
    socket.on('host-control', onHostControl);
    return () => socket.off('host-control', onHostControl);
  }, [socketEnabled, status, setMic, setCamera, showToast]);

  // Host: mute / camera-off (forced) or ask to unmute / start the camera (a request)
  const hostAct = (peer, action) => {
    const socket = getSocket();
    if (!socket || !socket.connected) return showToast('You are offline right now');
    socket.emit('host-control', { to: peer.socketId, action }, (res) => {
      if (res && res.ok) {
        showToast(
          action === 'mute'
            ? `${peer.name} was muted`
            : action === 'camera-off'
              ? `${peer.name}'s camera was turned off`
              : `Asked ${peer.name}`
        );
      } else {
        showToast((res && res.message) || 'Could not do that');
      }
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
  const { sendDraw, subscribeDraw, sendClear, subscribeClear, subscribeHistory } =
    useWhiteboardSocket(socketEnabled);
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
    if (status === 'replaced' || status === 'ended') setEnded(true);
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
  const sendMicOn = micOn && hasAudio;
  const sendCameraOn = cameraOn && hasVideo;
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

  const total = participants.length + 1;

  // Two tabs logged into the same account have the same name: add a short id to tell them apart
  const nameCounts = {};
  [user.name, ...peers.map((p) => p.name)].forEach((n) => {
    nameCounts[n] = (nameCounts[n] || 0) + 1;
  });
  const visiblePeers = peers.filter((p) => p.stream);
  const tileName = (p) => (nameCounts[p.name] > 1 ? `${p.name} ${shortId(p.socketId)}` : p.name);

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
                    name={tileName(p)}
                    status={describeConnectionState(p.state)}
                    busy={isBusyState(p.state)}
                    micOn={p.micOn}
                    cameraOn={p.cameraOn}
                    speakerOn={speakerOn}
                    sharing={p.sharing}
                    isHost={p.isHost}
                    controllable={isHost}
                    selected={selectedId === p.socketId}
                    onSelect={() => setSelectedId((cur) => (cur === p.socketId ? null : p.socketId))}
                    onMicAction={() => hostAct(p, p.micOn ? 'mute' : 'ask-unmute')}
                    onCameraAction={() => hostAct(p, p.cameraOn ? 'camera-off' : 'ask-camera-on')}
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
              />
              </div>

              <Controls
                micOn={micOn}
                cameraOn={cameraOn}
                speakerOn={speakerOn}
                hasAudio={hasAudio}
                hasVideo={hasVideo}
                onToggleMic={toggleMic}
                onToggleCamera={toggleCamera}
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

        {hostAsk && (
          <div className="ask-card" role="alertdialog" aria-live="assertive">
            <p>
              <strong>{hostAsk.by}</strong>{' '}
              {hostAsk.action === 'ask-unmute'
                ? 'asks you to unmute your microphone.'
                : 'asks you to turn on your camera.'}
            </p>
            <div className="modal-actions">
              <button className="secondary small-btn" onClick={() => setHostAsk(null)}>
                Not now
              </button>
              <button
                className="small-btn"
                onClick={() => {
                  if (hostAsk.action === 'ask-unmute') setMic(true);
                  else setCamera(true);
                  setHostAsk(null);
                }}
              >
                {hostAsk.action === 'ask-unmute' ? 'Unmute' : 'Turn on camera'}
              </button>
            </div>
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
          labelFor={(m) => (nameCounts[m.name] > 1 ? `${m.name} ${shortId(m.socketId)}` : m.name)}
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
              label: nameCounts[p.name] > 1 ? `${p.name} ${shortId(p.socketId)}` : p.name,
            }))}
          onSend={files.sendFiles}
          onCancel={files.cancel}
          onClear={files.clearFinished}
        />

        <aside className={`participants-panel ${sidePanel === 'people' ? 'open' : ''}`}>
          <h3>Participants ({total})</h3>
          <ul className="participants-list">
            <li className="participant">
              <span className="avatar">{initial(user.name)}</span>
              <span className="p-name">
                {user.name} <em>(You)</em>
              </span>
              {isHost && <span className="tag host-tag">Host</span>}
              <span className="tag">{shortId(mySocketId)}</span>
            </li>
            {participants.map((p) => {
              const route = (peers.find((x) => x.socketId === p.socketId) || {}).route;
              return (
                <li className="participant" key={p.socketId}>
                  <span className="avatar">{initial(p.name)}</span>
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
                  <span className="tag">{shortId(p.socketId)}</span>
                </li>
              );
            })}
          </ul>
          <p className="muted small-text turn-note">
            {forceRelay()
              ? 'Relay test mode: only the TURN server is used.'
              : hasTurn
                ? 'TURN relay available for calls across networks.'
                : 'No TURN server set up: calls between different networks may fail.'}
          </p>
        </aside>
      </div>
    </div>
  );
}
