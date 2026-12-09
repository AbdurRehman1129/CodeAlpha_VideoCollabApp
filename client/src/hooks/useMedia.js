import { useCallback, useEffect, useState } from 'react';
import usePersistentState from './usePersistentState.js';

const VIDEO_CONSTRAINTS = {
  width: { ideal: 1280 },
  height: { ideal: 720 },
  facingMode: 'user',
};
const AUDIO_CONSTRAINTS = { echoCancellation: true, noiseSuppression: true };

const friendlyError = (err) => {
  switch (err && err.name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'Camera/microphone permission was denied. Click the lock icon in the address bar, allow access, then press "Try again".';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No camera or microphone was found on this device.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Your camera or microphone is being used by another app or browser. Close it and press "Try again".';
    case 'SecurityError':
      return 'Camera access is blocked. Use https:// or localhost.';
    default:
      return (err && err.message) || 'Could not access the camera and microphone.';
  }
};

// Gets the user's camera + microphone. Falls back to audio-only when the camera
// is missing or busy, so the user can still join.
export default function useMedia(enabled = true) {
  const [stream, setStream] = useState(null);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Chosen devices (remembered). Changed on the pre-join screen, before the call starts.
  const [micId, setMicId] = usePersistentState('vc:micId', '');
  const [camId, setCamId] = usePersistentState('vc:camId', '');
  const [speakerId, setSpeakerId] = usePersistentState('vc:speakerId', '');
  const [devices, setDevices] = useState({ mics: [], cams: [], speakers: [] });
  // Remembered between visits: if you turned the camera off, it stays off after a refresh
  const [micOn, setMicOn] = usePersistentState('vc:micOn', true);
  const [cameraOn, setCameraOn] = usePersistentState('vc:cameraOn', true);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const toggleMic = useCallback(() => setMicOn((on) => !on), []);
  const toggleCamera = useCallback(() => setCameraOn((on) => !on), []);

  // Apply the on/off state to the real tracks. A disabled track sends silence / black
  // frames but stays connected, so turning it back on is instant (no renegotiation).
  useEffect(() => {
    if (stream) stream.getAudioTracks().forEach((t) => (t.enabled = micOn));
  }, [stream, micOn]);

  useEffect(() => {
    if (stream) stream.getVideoTracks().forEach((t) => (t.enabled = cameraOn));
  }, [stream, cameraOn]);

  // The list of devices. Names are only available after permission was given, so it is read
  // again whenever a stream was acquired and when something is plugged in or out.
  useEffect(() => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return undefined;
    let alive = true;
    const read = async () => {
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        if (!alive) return;
        const pick = (kind, fallback) =>
          all
            .filter((d) => d.kind === kind && d.deviceId)
            .map((d, i) => ({ id: d.deviceId, label: d.label || `${fallback} ${i + 1}` }));
        setDevices({
          mics: pick('audioinput', 'Microphone'),
          cams: pick('videoinput', 'Camera'),
          speakers: pick('audiooutput', 'Speaker'),
        });
      } catch {
        /* the list is optional */
      }
    };
    read();
    navigator.mediaDevices.addEventListener?.('devicechange', read);
    return () => {
      alive = false;
      navigator.mediaDevices.removeEventListener?.('devicechange', read);
    };
  }, [stream]);

  useEffect(() => {
    if (!enabled) return undefined;

    let cancelled = false;
    let acquired = null;

    const start = async () => {
      setLoading(true);
      setError('');
      setWarning('');

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setError('Camera access needs a secure page (https:// or localhost).');
        setLoading(false);
        return;
      }

      const get = (constraints) => navigator.mediaDevices.getUserMedia(constraints);
      // A chosen device is "ideal", so an unplugged one falls back to the default
      const chosen = (id) => (id ? { deviceId: { ideal: id } } : {});

      try {
        let s;
        try {
          s = await get({
            video: { ...VIDEO_CONSTRAINTS, ...chosen(camId) },
            audio: { ...AUDIO_CONSTRAINTS, ...chosen(micId) },
          });
        } catch (err) {
          if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') throw err;

          if (err.name === 'OverconstrainedError') {
            s = await get({ video: true, audio: true }); // relax the constraints
          } else {
            // Camera missing or busy: try microphone only
            try {
              s = await get({ video: false, audio: { ...AUDIO_CONSTRAINTS, ...chosen(micId) } });
              if (!cancelled) {
                setWarning(`Camera unavailable (${friendlyError(err)}) Joined with microphone only.`);
              }
            } catch {
              throw err; // nothing works, report the original problem
            }
          }
        }

        if (cancelled) {
          s.getTracks().forEach((t) => t.stop()); // component left while the prompt was open
          return;
        }
        acquired = s;
        setStream(s);
      } catch (err) {
        if (!cancelled) setError(friendlyError(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    start();

    return () => {
      cancelled = true;
      if (acquired) acquired.getTracks().forEach((t) => t.stop()); // turns the camera light off
      setStream(null);
    };
  }, [enabled, attempt, micId, camId]);

  const hasAudio = !!stream && stream.getAudioTracks().length > 0;
  const hasVideo = !!stream && stream.getVideoTracks().length > 0;
  // The devices really in use (the chosen one may have been unplugged)
  const trackDevice = (tracks) => (tracks[0] && tracks[0].getSettings && tracks[0].getSettings().deviceId) || '';
  const activeMicId = stream ? trackDevice(stream.getAudioTracks()) : '';
  const activeCamId = stream ? trackDevice(stream.getVideoTracks()) : '';

  return {
    stream,
    error,
    warning,
    loading,
    retry,
    micOn,
    cameraOn,
    toggleMic,
    toggleCamera,
    setMic: setMicOn, // used when the host mutes me / I accept "please unmute"
    setCamera: setCameraOn,
    hasAudio,
    hasVideo,
    devices,
    activeMicId,
    activeCamId,
    speakerId,
    setMicId,
    setCamId,
    setSpeakerId,
  };
}
