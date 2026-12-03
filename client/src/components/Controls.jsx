import {
  MicIcon,
  MicOffIcon,
  VideoIcon,
  VideoOffIcon,
  VolumeIcon,
  VolumeOffIcon,
  LeaveIcon,
} from './icons.jsx';

// Bottom control bar: mic, camera, speaker, leave
export default function Controls({
  micOn,
  cameraOn,
  speakerOn,
  hasAudio,
  hasVideo,
  onToggleMic,
  onToggleCamera,
  onToggleSpeaker,
  onLeave,
}) {
  return (
    <div className="controls-bar">
      <button
        className={`ctrl-btn ${micOn ? '' : 'off'}`}
        onClick={onToggleMic}
        disabled={!hasAudio}
        title={micOn ? 'Mute microphone' : 'Unmute microphone'}
        aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'}
      >
        {micOn ? <MicIcon /> : <MicOffIcon />}
      </button>

      <button
        className={`ctrl-btn ${cameraOn ? '' : 'off'}`}
        onClick={onToggleCamera}
        disabled={!hasVideo}
        title={cameraOn ? 'Turn camera off' : 'Turn camera on'}
        aria-label={cameraOn ? 'Turn camera off' : 'Turn camera on'}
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

      <button
        className="ctrl-btn leave"
        onClick={onLeave}
        title="Leave room"
        aria-label="Leave room"
      >
        <LeaveIcon />
      </button>
    </div>
  );
}
