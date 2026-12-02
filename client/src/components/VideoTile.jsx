import { useEffect, useRef } from 'react';
import useAudioLevel from '../hooks/useAudioLevel.js';
import { MicOffIcon } from './icons.jsx';

const initial = (name = '?') => name.trim().charAt(0).toUpperCase() || '?';

// Shows one person's video. isLocal = my own preview (muted + mirrored + mic meter).
// micOn / cameraOn control the muted badge and the "camera off" avatar.
export default function VideoTile({ stream, name, isLocal = false, micOn = true, cameraOn = true }) {
  const videoRef = useRef(null);

  const hasVideoTrack = !!stream && stream.getVideoTracks().length > 0;
  const hasAudio = !!stream && stream.getAudioTracks().length > 0;
  const showVideo = hasVideoTrack && cameraOn;
  const level = useAudioLevel(isLocal ? stream : null);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream || null;
  }, [stream]);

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
    </div>
  );
}
