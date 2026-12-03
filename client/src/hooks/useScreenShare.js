import { useCallback, useEffect, useRef, useState } from 'react';

// Screen sharing with getDisplayMedia.
//  - supported: false on phones (iPhone Safari and Android Chrome cannot share their screen)
//  - sharing:   true while I am presenting
//  - screenStream: what to show in MY tile while sharing (screen picture + my mic for the meter)
//  - toggle():  start or stop
// setOutgoingVideo(track | null) swaps the picture sent to every participant.
export default function useScreenShare({ localStream, setOutgoingVideo, enabled }) {
  const [sharing, setSharing] = useState(false);
  const [screenStream, setScreenStream] = useState(null);
  const [error, setError] = useState('');
  const trackRef = useRef(null);

  const supported =
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices &&
    typeof navigator.mediaDevices.getDisplayMedia === 'function';

  const stop = useCallback(async () => {
    const track = trackRef.current;
    if (!track) return;
    trackRef.current = null;
    track.onended = null;
    track.stop(); // ends the browser's "sharing this screen" indicator
    setSharing(false);
    setScreenStream(null);
    await setOutgoingVideo(null); // back to the camera
  }, [setOutgoingVideo]);

  const start = useCallback(async () => {
    if (!supported || trackRef.current) return;
    setError('');
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 15, max: 30 } },
        audio: false,
      });
      const track = display.getVideoTracks()[0];
      if ('contentHint' in track) track.contentHint = 'detail'; // favour sharp text over smoothness
      trackRef.current = track;

      // The browser's own "Stop sharing" button ends the track
      track.onended = () => {
        stop();
      };

      await setOutgoingVideo(track);

      const audioTracks = localStream ? localStream.getAudioTracks() : [];
      setScreenStream(new MediaStream([track, ...audioTracks]));
      setSharing(true);
    } catch (err) {
      // Closing the picker without choosing anything is not an error
      if (err.name !== 'NotAllowedError' && err.name !== 'AbortError') {
        setError(`Could not share your screen: ${err.message}`);
      }
    }
  }, [supported, localStream, setOutgoingVideo, stop]);

  const toggle = useCallback(() => (trackRef.current ? stop() : start()), [start, stop]);

  // If the room connection is torn down while sharing (e.g. the session was replaced),
  // stop the capture too
  useEffect(() => {
    if (!enabled && trackRef.current) stop();
  }, [enabled, stop]);

  useEffect(
    () => () => {
      const track = trackRef.current;
      if (track) {
        track.onended = null;
        track.stop();
        trackRef.current = null;
      }
    },
    []
  );

  return { supported, sharing, screenStream, error, toggle };
}
