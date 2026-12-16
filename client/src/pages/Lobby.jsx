import ThemeToggle from '../components/ThemeToggle.jsx';
import { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import api from '../api/axios.js';
import { exportKey, generateRoomKey } from '../lib/crypto.js';
import { extractKeyText, forgetStoredKey } from '../lib/roomKey.js';

// Accepts a plain room ID or a full invite link and returns just the room ID
const extractRoomId = (input) => {
  let value = input.trim();
  const match = value.match(/\/room\/([^/?#\s]+)/i);
  if (match) value = match[1];
  return value.toLowerCase();
};

// A list of common values plus "Custom" for typing any number
function LimitField({ label, value, onChange, options, min, max, format }) {
  const [custom, setCustom] = useState(false);
  return (
    <label>
      {label}
      <select
        value={custom ? 'custom' : value}
        onChange={(e) => {
          const isCustom = e.target.value === 'custom';
          setCustom(isCustom);
          onChange(isCustom ? value || min : Number(e.target.value));
        }}
      >
        {options.map((n) => <option key={n} value={n}>{format(n)}</option>)}
        <option value="custom">Custom...</option>
      </select>
      {custom && (
        <input type="number" min={min} max={max} value={value || ''} aria-label={`Custom ${label}`}
          placeholder={`${min} to ${max}`} onChange={(e) => onChange(Number(e.target.value))} />
      )}
    </label>
  );
}

export default function Lobby() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [joinInput, setJoinInput] = useState('');
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);

  const [maxUsers, setMaxUsers] = useState(5);
  const [durationMinutes, setDuration] = useState(0);
  const [recent, setRecent] = useState([]);
  useEffect(() => {
    api
      .get('/profile/history')
      .then((res) => setRecent(res.data.meetings.slice(0, 4)))
      .catch(() => {}); // the lobby works without it
  }, []);

  const handleCreate = async () => {
    setError('');
    if (maxUsers < 2 || maxUsers > 10 || durationMinutes > 1440 || !Number.isInteger(durationMinutes)) {
      setError('Use 2 to 10 people and at most 1440 minutes');
      return;
    }
    setCreating(true);
    try {
      // The room key is made here, in the browser, and only ever travels inside the link's
      // #fragment. The server never sees it.
      const keyText = await exportKey(await generateRoomKey());
      const res = await api.post('/rooms', { maxUsers, durationMinutes });
      navigate(`/room/${res.data.room.roomId}#key=${keyText}`, { state: { creating: true } });
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Could not create a room');
      setCreating(false);
    }
  };

  const handleJoin = async (e) => {
    e.preventDefault();
    setError('');
    const roomId = extractRoomId(joinInput);
    if (!roomId) {
      setError('Enter a room ID or invite link');
      return;
    }
    setJoining(true);
    try {
      await api.get(`/rooms/${roomId}`); // make sure it exists
      // An invite link carries the key; a plain room ID does not (the room asks for it)
      const keyText = /\/room\//i.test(joinInput) ? extractKeyText(joinInput) : '';
      // A plain room ID must not reuse a key this tab remembers from an earlier visit: the
      // person has to bring the key (the invite link), exactly like a new device would.
      if (!keyText) forgetStoredKey(roomId);
      navigate(`/room/${roomId}${keyText ? `#key=${keyText}` : ''}`);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not join the room');
      setJoining(false);
    }
  };

  return (
    <div className="lobby">
      <nav className="topbar">
        <strong className="brand"><span>▶</span> VideoCollab</strong>
        <ThemeToggle />
        <Link to="/profile" className="user-chip">
          <span className="avatar">
            {user.avatar ? <img className="avatar-img" src={user.avatar} alt="" /> : user.name.charAt(0).toUpperCase()}
          </span>
          {user.name}
        </Link>
        <button className="secondary small-btn" onClick={logout}>Log out</button>
      </nav>

      <main className="lobby-main">
        <header className="hero rise">
          <h1>Welcome back, <em>{user.name.split(' ')[0]}</em></h1>
          <p className="muted">Meet face to face, share your screen and draw ideas together.</p>
        </header>
        {error && <div className="error" role="alert">{error}</div>}

        <div className="lobby-grid">
          <section className="tile rise">
            <h2>New meeting</h2>
            <p className="muted">You are the host and decide who gets in.</p>
            <div className="field-row">
              <LimitField label="Max Participants" value={maxUsers} onChange={setMaxUsers}
                options={[2, 3, 4, 5]} min={2} max={10} format={(n) => `${n} People`} />
              <LimitField label="Time Limit (Minutes)" value={durationMinutes} onChange={setDuration}
                options={[0, 15, 30, 60, 120]} min={1} max={1440} format={(n) => (n ? `${n} Minutes` : 'No Limit')} />
            </div>
            {maxUsers > 5 && <p className="muted">Above 5 people, video quality may drop.</p>}
            <button onClick={handleCreate} disabled={creating}>{creating ? 'Creating...' : 'Start meeting'}</button>
          </section>

          <form className="tile rise" onSubmit={handleJoin}>
            <h2>Join a meeting</h2>
            <p className="muted">Paste the invite link or room ID you received.</p>
            <label>
              Invite link or room ID
              <input value={joinInput} onChange={(e) => setJoinInput(e.target.value)} placeholder="abc-defg-hij" />
            </label>
            <button disabled={joining}>{joining ? 'Joining...' : 'Join meeting'}</button>
          </form>
        </div>

        <section className="tile rise">
          <h2>Recent meetings</h2>
          {recent.length === 0 && <p className="muted">Your meetings will appear here.</p>}
          {recent.map((m) => (
            <div className="recent-row" key={m.id}>
              <strong>{m.roomId}</strong>
              <span className="muted">{m.hosted ? 'Host' : 'Guest'} · {new Date(m.joinedAt).toLocaleString()}</span>
              {m.active ? <Link to={`/room/${m.roomId}`}>Rejoin</Link> : <span className="muted">Ended</span>}
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
