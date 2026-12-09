import { useEffect, useRef, useState } from 'react';
import useAudioLevel from '../hooks/useAudioLevel.js';
import { MicIcon, MicOffIcon, VideoIcon, VideoOffIcon, RemoveUserIcon } from './icons.jsx';

const initial = (name = '?') => name.trim().charAt(0).toUpperCase() || '?';

// Shows one person's video.
// isLocal = my own preview (muted + mirrored + mic meter).
// status  = optional text for remote tiles, e.g. the connection state.
// sharing = this person is sharing their screen (shown uncropped, even if their camera is off).
// mirror  = flip the picture like a mirror (default: only my own camera preview).
// speakerOn = false silences the audio of remote tiles.
// busy    = show a "connecting" overlay (remote tile that is not connected yet).
export default function VideoTile({
  stream,
  name,
  isLocal = false,
  micOn = true,
  cameraOn = true,
  status = '',
  busy = false,
  speakerOn = true,
  speakerId = '', // chosen output device (Chrome / Edge only)
  sharing = false,
  mirror = isLocal,
  isHost = false, // this person is the meeting host (shows a small badge)
  // Host controls: when I am the host, clicking somebody else's tile shows mic / camera buttons
  controllable = false,
  selected = false,
  onSelect,
  onMicAction,
  onCameraAction,
  onRemove,
  avatar = '',
  micLocked = false, // the host muted this person
  camLocked = false, // the host turned this person's camera off
}) {
  const videoRef = useRef(null);
  const [blocked, setBlocked] = useState(false); // browser refused to autoplay with sound

  const hasVideoTrack = !!stream && stream.getVideoTracks().length > 0;
  const hasAudio = !!stream && stream.getAudioTracks().length > 0;
  const showVideo = hasVideoTrack && (sharing || (cameraOn && !camLocked));
  const level = useAudioLevel(isLocal ? stream : null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;
    video.srcObject = stream || null;
    setBlocked(false);
    if (stream && !isLocal) {
      const p = video.play();
      if (p && p.catch) p.catch(() => setBlocked(true));
    }
    return () => {
      video.srcObject = null; // lets the browser free the stream when the tile is removed
    };
  }, [stream, isLocal]);

  // Speaker off, or muted by the host: silence this audio on this device. The second check
  // also holds if the muted person's browser is tampered with.
  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = isLocal || !speakerOn || micLocked;
  }, [isLocal, speakerOn, micLocked, stream]);

  useEffect(() => {
    const video = videoRef.current;
    if (video && !isLocal && speakerId && typeof video.setSinkId === 'function') {
      video.setSinkId(speakerId).catch(() => {}); // unplugged or not allowed: keep the default
    }
  }, [speakerId, isLocal, stream]);

  const playNow = () => {
    const video = videoRef.current;
    if (video) video.play().then(() => setBlocked(false)).catch(() => {});
  };

  const stop = (fn) => (e) => {
    e.stopPropagation(); // the buttons must not close the overlay by clicking the tile
    fn();
  };

  return (
    <div
      className={`video-tile ${controllable ? 'controllable' : ''} ${selected ? 'selected' : ''}`}
      onClick={controllable ? onSelect : undefined}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={isLocal || !speakerOn || micLocked} /* never play my own audio back to myself */
        className={`${mirror ? 'mirror' : ''} ${sharing ? 'contain' : ''}`}
        style={{ display: showVideo ? 'block' : 'none' }}
      />
      {!showVideo && <div className="tile-avatar">
          {avatar ? <img className="avatar-img" src={avatar} alt="" /> : initial(name)}
        </div>}

      <div className="tile-label">
        {name}
        {isLocal && ' (You)'}
        {isHost && <span className="host-badge">Host</span>}
        {sharing && <span className="tile-status"> · sharing screen</span>}
        {status && <span className="tile-status"> · {status}</span>}
      </div>

      {!micOn && (
        <div className="muted-badge" title="Microphone is off">
          <MicOffIcon size={16} />
        </div>
      )}

      {isLocal && hasAudio && micOn && (
        <div className="mic-meter" title="Microphone level">
          <div className="mic-meter-fill" style={{ width: `${level}%` }} />
        </div>
      )}

      {controllable && selected && (
        <div className="host-tools" role="group" aria-label={`Controls for ${name}`}>
          <button
            className={`host-tool ${micLocked ? '' : 'danger'}`}
            onClick={stop(onMicAction)}
            title={micLocked ? `Allow ${name} to unmute` : `Mute ${name}`}
            aria-label={micLocked ? `Allow ${name} to unmute` : `Mute ${name}`}
          >
            {micLocked ? <MicIcon size={20} /> : <MicOffIcon size={20} />}
          </button>
          <button
            className={`host-tool ${camLocked ? '' : 'danger'}`}
            onClick={stop(onCameraAction)}
            title={camLocked ? `Allow ${name}'s camera` : `Turn off ${name}'s camera`}
            aria-label={camLocked ? `Allow ${name}'s camera` : `Turn off ${name}'s camera`}
          >
            {camLocked ? <VideoIcon size={20} /> : <VideoOffIcon size={20} />}
          </button>
          <button className="host-tool danger" onClick={stop(onRemove)} title={`Remove ${name}`} aria-label={`Remove ${name}`}>
            <RemoveUserIcon size={20} />
          </button>
        </div>
      )}

      {busy && (
        <div className="tile-busy">
          <span className="spinner" />
          <span>{status}</span>
        </div>
      )}

      {blocked && (
        <button className="play-overlay" onClick={playNow}>
          Click to play
        </button>
      )}
    </div>
  );
}
