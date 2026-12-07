import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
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

export default function Lobby() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [joinInput, setJoinInput] = useState('');
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);

  const handleCreate = async () => {
    setError('');
    setCreating(true);
    try {
      // The room key is made here, in the browser, and only ever travels inside the link's
      // #fragment. The server never sees it.
      const keyText = await exportKey(await generateRoomKey());
      const res = await api.post('/rooms');
      navigate(`/room/${res.data.room.roomId}#key=${keyText}`);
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
    <div className="center-screen">
      <div className="card lobby-card">
        <div className="lobby-header">
          <div>
            <h1>Hello, {user.name}</h1>
            <p className="muted">{user.email}</p>
          </div>
          <button className="secondary small-btn" onClick={logout}>
            Log out
          </button>
        </div>

        {error && <div className="error">{error}</div>}

        <button onClick={handleCreate} disabled={creating}>
          {creating ? 'Creating room...' : 'Create new room'}
        </button>

        <div className="divider">
          <span>or join one</span>
        </div>

        <form className="join-form" onSubmit={handleJoin}>
          <input
            type="text"
            value={joinInput}
            onChange={(e) => setJoinInput(e.target.value)}
            placeholder="Room ID or invite link (abc-defg-hij)"
          />
          <button type="submit" disabled={joining}>
            {joining ? 'Joining...' : 'Join'}
          </button>
        </form>
      </div>
    </div>
  );
}
