import ThemeToggle from './ThemeToggle.jsx';
import { useEffect, useRef, useState } from 'react';
import useAudioLevel from '../hooks/useAudioLevel.js';
import { playTestTone } from '../lib/testTone.js';
import { MicIcon, MicOffIcon, VideoIcon, VideoOffIcon } from './icons.jsx';

const canChooseSpeaker = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

function DeviceSelect({ label, value, options, onChange, children }) {
  if (options.length === 0) return null;
  return (
    <label className="prejoin-field">
      <span>{label}</span>
      <div className="prejoin-select-row">
        <select value={options.some((o) => o.id === value) ? value : ''} onChange={(e) => onChange(e.target.value)}>
          {!options.some((o) => o.id === value) && <option value="">Default</option>}
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        {children}
      </div>
    </label>
  );
}

// "Check your camera and microphone" screen shown before entering a room.
// The stream shown here is the same one the call uses, so nothing is asked twice.
export default function PreJoin({
  room,
  user,
  creating,
  stream,
  loading,
  error,
  warning,
  retry,
  micOn,
  cameraOn,
  toggleMic,
  toggleCamera,
  devices,
  micId,
  camId,
  speakerId,
  setMicId,
  setCamId,
  setSpeakerId,
  onJoin,
  onCancel,
}) {
  const videoRef = useRef(null);
  const level = useAudioLevel(stream);
  const [testing, setTesting] = useState(false);
  const hasVideo = !!stream && stream.getVideoTracks().length > 0;
  const hasAudio = !!stream && stream.getAudioTracks().length > 0;
  const showVideo = hasVideo && cameraOn;

  useEffect(() => {
    const video = videoRef.current;
    if (video) video.srcObject = stream || null;
  }, [stream, showVideo]);

  const test = async () => {
    setTesting(true);
    try {
      await playTestTone(speakerId);
    } catch {
      /* the browser blocked the sound: nothing to do */
    }
    setTimeout(() => setTesting(false), 700);
  };

  return (
    <div className="center-screen prejoin-screen">
      <ThemeToggle className="floating" />
      <div className="prejoin card">
        <div className="prejoin-preview">
          <div className="prejoin-video">
            {showVideo ? (
              <video ref={videoRef} autoPlay playsInline muted className="mirror" />
            ) : (
              <div className="prejoin-off">
                {loading ? (
                  <span className="spinner big" aria-label="Starting camera" />
                ) : user.avatar ? (
                  <img className="avatar-img" src={user.avatar} alt="" />
                ) : (
                  <span className="prejoin-initial">{user.name.charAt(0).toUpperCase()}</span>
                )}
                <p className="muted">{loading ? 'Allow the camera and microphone to continue' : hasVideo ? 'Camera is off' : 'No camera'}</p>
              </div>
            )}
            <div className="prejoin-toggles">
              <button
                type="button"
                className={`round-btn btn-anim ${micOn && hasAudio ? '' : 'off'}`}
                onClick={toggleMic}
                disabled={!hasAudio}
                aria-pressed={micOn}
                aria-label={micOn ? 'Turn microphone off' : 'Turn microphone on'}
              >
                {micOn && hasAudio ? <MicIcon /> : <MicOffIcon />}
              </button>
              <button
                type="button"
                className={`round-btn btn-anim ${cameraOn && hasVideo ? '' : 'off'}`}
                onClick={toggleCamera}
                disabled={!hasVideo}
                aria-pressed={cameraOn}
                aria-label={cameraOn ? 'Turn camera off' : 'Turn camera on'}
              >
                {cameraOn && hasVideo ? <VideoIcon /> : <VideoOffIcon />}
              </button>
            </div>
          </div>
          {hasAudio && (
            <div className="prejoin-meter" title="Speak to test your microphone">
              <MicIcon size={16} />
              <div className="mic-meter-track"><div className="mic-meter-fill" style={{ width: micOn ? `${level}%` : '0%' }} /></div>
            </div>
          )}
        </div>

        <div className="prejoin-side">
          <h1>{creating ? 'Ready to start?' : 'Ready to join?'}</h1>
          <p className="muted">
            Room <strong>{room.roomId}</strong>
            {room.host?.name ? ` · hosted by ${room.host.name}` : ''}
          </p>

          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          {warning && <div className="warning">{warning}</div>}

          <DeviceSelect label="Microphone" value={micId} options={devices.mics} onChange={setMicId} />
          <DeviceSelect label="Camera" value={camId} options={devices.cams} onChange={setCamId} />
          {canChooseSpeaker && (
            <DeviceSelect label="Speaker" value={speakerId} options={devices.speakers} onChange={setSpeakerId}>
              <button type="button" className="secondary small-btn btn-anim" onClick={test} disabled={testing}>
                {testing ? 'Playing...' : 'Test'}
              </button>
            </DeviceSelect>
          )}

          <div className="prejoin-actions">
            {error ? (
              <>
                <button className="btn-anim" onClick={retry}>Try again</button>
                <button className="secondary btn-anim" onClick={onJoin}>Join without devices</button>
              </>
            ) : (
              <button className="btn-anim join-now" onClick={onJoin} disabled={loading}>
                {loading ? 'Waiting for camera...' : creating ? 'Start meeting' : 'Join now'}
              </button>
            )}
            <button className="secondary btn-anim" onClick={onCancel}>Cancel</button>
          </div>
        </div>
      </div>
    </div>
  );
}
