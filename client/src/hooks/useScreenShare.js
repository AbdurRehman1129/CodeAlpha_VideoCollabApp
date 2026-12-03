import { useCallback, useEffect, useRef, useState } from 'react';
import { getSocket } from '../socket/socket.js';

// Screen sharing with getDisplayMedia.
//  - supported: false on phones (iPhone Safari and Android Chrome cannot share their screen)
//  - sharing:   true while I am presenting
//  - screenStream: what to show in MY tile while sharing (screen picture + my mic for the meter)
//  - toggle():  start or stop
//  - blockedBy: name of ANOTHER participant who is sharing right now (only one sharer at a time)
//  - stop():    stop sharing (used by the "Stop sharing" button in the banner)
// setOutgoingVideo(track | null) swaps the picture sent to every participant.
export default function useScreenShare({ localStream, setOutgoingVideo, enabled, blockedBy = null }) {
  const [sharing, setSharing] = useState(false);
  const [screenStream, setScreenStream] = useState(null);
  const [error, setError] = useState('');
  const trackRef = useRef(null);
  const startingRef = useRef(false); // the browser picker is open
  const mountedRef = useRef(true);
  const blockedByRef = useRef(blockedBy);
  blockedByRef.current = blockedBy;

  const supported =
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices &&
    typeof navigator.mediaDevices.getDisplayMedia === 'function';

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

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
    if (!supported || trackRef.current || startingRef.current) return;

    // Only one sharer at a time: do not even open the picker if someone is presenting
    if (blockedByRef.current) {
      setError(`${blockedByRef.current} is already sharing their screen. Wait until they stop.`);
      return;
    }

    setError('');
    startingRef.current = true;
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 15, max: 30 } },
        audio: false,
      });
      const track = display.getVideoTracks()[0];

      // Left the room, or someone else started sharing while the picker was open
      if (!mountedRef.current || blockedByRef.current) {
        track.stop();
        if (mountedRef.current && blockedByRef.current) {
          setError(`${blockedByRef.current} is already sharing their screen. Wait until they stop.`);
        }
        return;
      }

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
    } finally {
      startingRef.current = false;
    }
  }, [supported, localStream, setOutgoingVideo, stop]);

  const toggle = useCallback(() => (trackRef.current ? stop() : start()), [start, stop]);

  // The server refused my share (two people clicked at the same moment, or I re-joined while
  // somebody else was presenting): undo it
  useEffect(() => {
    const socket = getSocket();
    if (!enabled || !socket) return undefined;
    const onDenied = ({ by } = {}) => {
      stop();
      setError(`${by || 'Someone'} is already sharing their screen. Wait until they stop.`);
    };
    socket.on('share-denied', onDenied);
    return () => socket.off('share-denied', onDenied);
  }, [enabled, stop]);

  // If the room connection is torn down while sharing (e.g. the session was replaced),
  // stop the capture too
  useEffect(() => {
    if (!enabled && trackRef.current) stop();
  }, [enabled, stop]);

  // Clear an old message after a few seconds
  useEffect(() => {
    if (!error) return undefined;
    const t = setTimeout(() => setError(''), 6000);
    return () => clearTimeout(t);
  }, [error]);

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

  return { supported, sharing, screenStream, error, toggle, stop, blockedBy };
}
