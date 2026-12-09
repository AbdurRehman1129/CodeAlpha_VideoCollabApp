import { useEffect, useState } from 'react';
import { connectSocket } from '../socket/socket.js';

const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
};

// Call before useRoomSocket so the listener exists before joining
export function useMeetingTimer(enabled) {
  const [timer, setTimer] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    const socket = connectSocket();
    // offset corrects a device whose clock is wrong
    const onTimer = (t) => setTimer({ ...t, offset: t.now - Date.now() });
    socket.on('room-timer', onTimer);
    return () => socket.off('room-timer', onTimer);
  }, [enabled]);
  return timer;
}

export default function MeetingTimer({ timer }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  if (!timer) return null;
  const now = Date.now() + timer.offset;
  const left = timer.endsAt ? timer.endsAt - now : null;
  return (
    <span className={`timer-pill ${left !== null && left < 60000 ? 'urgent' : ''}`}>
      {clock(now - timer.startedAt)}
      {left !== null && ` · ${clock(left)} left`}
    </span>
  );
}
