import { useEffect, useRef, useState } from 'react';
import useAudioLevel from '../hooks/useAudioLevel.js';
import { MicOffIcon } from './icons.jsx';

const initial = (name = '?') => name.trim().charAt(0).toUpperCase() || '?';

// Shows one person's video.
// isLocal = my own preview (muted + mirrored + mic meter).
// status  = optional text for remote tiles, e.g. the connection state.
// busy    = show a "connecting" overlay (remote tile that is not connected yet).
export default function VideoTile({
  stream,
  name,
  isLocal = false,
  micOn = true,
  cameraOn = true,
  status = '',
  busy = false,
}) {
  const videoRef = useRef(null);
  const [blocked, setBlocked] = useState(false); // browser refused to autoplay with sound

  const hasVideoTrack = !!stream && stream.getVideoTracks().length > 0;
  const hasAudio = !!stream && stream.getAudioTracks().length > 0;
  const showVideo = hasVideoTrack && cameraOn;
  const level = useAudioLevel(isLocal ? stream : null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = stream || null;
    setBlocked(false);
    if (stream && !isLocal) {
      const p = video.play();
      if (p && p.catch) p.catch(() => setBlocked(true));
    }
  }, [stream, isLocal]);

  const playNow = () => {
    const video = videoRef.current;
    if (video) video.play().then(() => setBlocked(false)).catch(() => {});
  };

  return (
    <div className="video-tile">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={isLocal} /* never play my own audio back to myself */
        className={isLocal ? 'mirror' : ''}
        style={{ display: showVideo ? 'block' : 'none' }}
      />
      {!showVideo && <div className="tile-avatar">{initial(name)}</div>}

      <div className="tile-label">
        {name}
        {isLocal && ' (You)'}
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
