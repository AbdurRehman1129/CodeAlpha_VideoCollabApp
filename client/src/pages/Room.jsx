import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import api from '../api/axios.js';

// Placeholder room page: video, chat, etc. are added in later phases
export default function Room() {
  const { roomId } = useParams();
  const navigate = useNavigate();

  const [room, setRoom] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setLoading(true);
    setError('');
    api
      .get(`/rooms/${roomId}`)
      .then((res) => setRoom(res.data.room))
      .catch((err) => setError(err.response?.data?.message || 'Could not load the room'))
      .finally(() => setLoading(false));
  }, [roomId]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError('Could not copy the link');
    }
  };

  if (loading) return <div className="center-screen">Loading room...</div>;

  if (error && !room) {
    return (
      <div className="center-screen">
        <div className="card">
          <h1>Room unavailable</h1>
          <div className="error">{error}</div>
          <button onClick={() => navigate('/')}>Back to lobby</button>
        </div>
      </div>
    );
  }

  return (
    <div className="room-page">
      <header className="room-header">
        <div>
          <strong>Room: {room.roomId}</strong>
          <span className="muted small-text"> · hosted by {room.host?.name}</span>
        </div>
        <div className="room-actions">
          <button className="secondary small-btn" onClick={copyLink}>
            {copied ? 'Copied!' : 'Copy invite link'}
          </button>
          <button className="danger small-btn" onClick={() => navigate('/')}>
            Leave
          </button>
        </div>
      </header>

      <main className="room-main">
        <p className="muted">Video call area. Coming in the next phases.</p>
      </main>
    </div>
  );
}
