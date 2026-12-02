import { useEffect, useRef } from 'react';
import useAudioLevel from '../hooks/useAudioLevel.js';

const initial = (name = '?') => name.trim().charAt(0).toUpperCase() || '?';

// Shows one person's video. isLocal = my own preview (muted + mirrored + mic meter).
export default function VideoTile({ stream, name, isLocal = false }) {
  const videoRef = useRef(null);

  const hasVideo = !!stream && stream.getVideoTracks().length > 0;
  const hasAudio = !!stream && stream.getAudioTracks().length > 0;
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
        style={{ display: hasVideo ? 'block' : 'none' }}
      />
      {!hasVideo && <div className="tile-avatar">{initial(name)}</div>}

      <div className="tile-label">
        {name}
        {isLocal && ' (You)'}
      </div>

      {isLocal && hasAudio && (
        <div className="mic-meter" title="Microphone level">
          <div className="mic-meter-fill" style={{ width: `${level}%` }} />
        </div>
      )}
    </div>
  );
}
