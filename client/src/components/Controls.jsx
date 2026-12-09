import {
  MicIcon,
  MicOffIcon,
  VideoIcon,
  VideoOffIcon,
  VolumeIcon,
  VolumeOffIcon,
  ScreenShareIcon,
  BoardIcon,
  LeaveIcon,
  EndAllIcon,
} from './icons.jsx';

// Bottom control bar: mic, camera, speaker, screen share (laptops only), whiteboard, leave
export default function Controls({
  micOn,
  cameraOn,
  speakerOn,
  hasAudio,
  hasVideo,
  showShare = false,
  sharing = false,
  shareBlockedBy = null,
  boardOpen = false,
  boardActivity = false,
  onToggleBoard,
  onToggleMic,
  onToggleCamera,
  onToggleSpeaker,
  onToggleShare,
  onLeave,
  isHost = false,
  onEndForAll,
  micLocked = false,
  camLocked = false,
}) {
  const micLabel = micLocked ? 'The host muted you' : micOn ? 'Mute microphone' : 'Unmute microphone';
  const camLabel = camLocked ? 'The host turned off your camera' : cameraOn ? 'Turn camera off' : 'Turn camera on';
  return (
    <div className="controls-bar">
      <button
        className={`ctrl-btn ${micOn && !micLocked ? '' : 'off'}`}
        onClick={onToggleMic}
        disabled={!hasAudio || micLocked}
        title={micLabel}
        aria-label={micLabel}
      >
        {micOn ? <MicIcon /> : <MicOffIcon />}
      </button>

      <button
        className={`ctrl-btn ${cameraOn && !camLocked ? '' : 'off'}`}
        onClick={onToggleCamera}
        disabled={!hasVideo || camLocked}
        title={camLabel}
        aria-label={camLabel}
      >
        {cameraOn ? <VideoIcon /> : <VideoOffIcon />}
      </button>

      <button
        className={`ctrl-btn ${speakerOn ? '' : 'off'}`}
        onClick={onToggleSpeaker}
        title={speakerOn ? 'Mute everyone else (speaker)' : 'Unmute everyone else (speaker)'}
        aria-label={speakerOn ? 'Mute speaker' : 'Unmute speaker'}
      >
        {speakerOn ? <VolumeIcon /> : <VolumeOffIcon />}
      </button>

      {showShare && (
        <button
          className={`ctrl-btn ${sharing ? 'active' : ''}`}
          onClick={onToggleShare}
          disabled={!hasVideo || (!!shareBlockedBy && !sharing)}
          title={
            !hasVideo
              ? 'Screen sharing needs a camera connection'
              : shareBlockedBy && !sharing
                ? `${shareBlockedBy} is sharing their screen`
                : sharing
                ? 'Stop sharing your screen'
                : 'Share your screen'
          }
          aria-label={sharing ? 'Stop sharing your screen' : 'Share your screen'}
        >
          <ScreenShareIcon />
        </button>
      )}

      <button
        className={`ctrl-btn ${boardOpen ? 'active' : ''}`}
        onClick={onToggleBoard}
        title={boardOpen ? 'Close the whiteboard' : 'Open the whiteboard'}
        aria-label={boardOpen ? 'Close the whiteboard' : 'Open the whiteboard'}
      >
        <BoardIcon />
        {boardActivity && !boardOpen && <span className="ctrl-dot" aria-label="Someone is drawing" />}
      </button>

      <button
        className="ctrl-btn leave"
        onClick={onLeave}
        title="Leave room"
        aria-label="Leave room"
      >
        <LeaveIcon />
      </button>

      {isHost && (
        <button
          className="ctrl-btn end-all"
          onClick={onEndForAll}
          title="End meeting for everyone"
          aria-label="End meeting for everyone"
        >
          <EndAllIcon />
        </button>
      )}
    </div>
  );
}
