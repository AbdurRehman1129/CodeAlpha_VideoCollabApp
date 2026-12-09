import PasswordInput from '../components/PasswordInput.jsx';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/axios.js';
import { useAuth } from '../context/AuthContext.jsx';

// Shrinks any photo to a small square, so it is quick to send and store
const shrink = async (file) => {
  const image = await createImageBitmap(file);
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  canvas
    .getContext('2d')
    .drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 96, 96);
  return canvas.toDataURL('image/jpeg', 0.7);
};

function Section({ title, fields = [], button, danger, onSubmit }) {
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((f) => [f.key, f.initial || ''])));
  const [note, setNote] = useState({});
  const submit = async (e) => {
    e.preventDefault();
    try {
      await onSubmit(values);
      setNote({ ok: 'Saved' });
      setValues((v) => ({ ...v, currentPassword: '', password: '' }));
    } catch (err) {
      setNote({ error: err.response?.data?.message || 'Something went wrong' });
    }
  };
  return (
    <form className="card profile-section" onSubmit={submit}>
      <h3>{title}</h3>
      {fields.map((f) => (
        <label key={f.key}>
          {f.label}
          {(() => {
            const Field = f.type === 'password' ? PasswordInput : 'input';
            return (
              <Field
                {...(f.type !== 'password' && { type: f.type || 'text' })}
                value={values[f.key]}
                onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                required
              />
            );
          })()}
        </label>
      ))}
      {note.error && <div className="error">{note.error}</div>}
      {note.ok && <p className="muted">{note.ok}</p>}
      <button className={danger ? 'danger' : ''}>{button}</button>
    </form>
  );
}

const duration = ({ durationSec: sec }) => {
  if (sec === null) return '—';
  const h = Math.floor(sec / 3600);
  const min = Math.floor((sec % 3600) / 60);
  return h ? `${h}h ${min}m` : min ? `${min}m ${sec % 60}s` : `${sec}s`;
};

function History() {
  const [list, setList] = useState(null);
  const [filter, setFilter] = useState('All');
  const [error, setError] = useState('');
  useEffect(() => {
    api
      .get('/profile/history')
      .then((res) => setList(res.data.meetings))
      .catch(() => setError('Could not load your meetings'));
  }, []);
  if (error) return <div className="error">{error}</div>;
  if (!list) return <p className="muted">Loading...</p>;
  const tests = { All: () => true, Hosted: (m) => m.hosted, Joined: (m) => !m.hosted, Ended: (m) => !m.active };
  const rows = list.filter(tests[filter]);
  return (
    <div className="card">
      <div className="chips">
        {Object.keys(tests).map((name) => (
          <button key={name} className={`small-btn ${filter === name ? '' : 'secondary'}`} onClick={() => setFilter(name)}>
            {name}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="muted">No meetings here yet.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Room</th><th>Role</th><th>Date</th><th>Duration</th><th>Status</th></tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id}>
                  <td>{m.active ? <Link to={`/room/${m.roomId}`}>{m.roomId}</Link> : m.roomId}</td>
                  <td>{m.hosted ? 'Host' : 'Guest'}</td>
                  <td>{new Date(m.joinedAt).toLocaleString()}</td>
                  <td>{duration(m)}</td>
                  <td>{m.active ? 'Active' : 'Ended'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function Profile() {
  const { user, setUser, logout } = useAuth();
  const [error, setError] = useState('');
  const [tab, setTab] = useState('Profile');
  const current = { key: 'currentPassword', label: 'Current password', type: 'password' };
  const save = async (method, url, data) => {
    const res = await api[method](url, data);
    setUser(res.data.user);
  };
  const setAvatar = async (file) => {
    setError('');
    try {
      await save('put', '/profile/avatar', { avatar: file ? await shrink(file) : '' });
    } catch (err) {
      setError(err.response?.data?.message || 'Could not use that picture');
    }
  };

  return (
    <div className="dash">
      <aside className="dash-nav">
        <Link to="/">← Dashboard</Link>
        {['Profile', 'Security', 'Meetings'].map((name) => (
          <button key={name} className={tab === name ? '' : 'secondary'} onClick={() => setTab(name)}>
            {name}
          </button>
        ))}
      </aside>
      <main className="dash-main">
        <h1>{tab}</h1>
        {tab === 'Profile' && (
          <>
            <div className="card profile-hero">
              <div className="cover" />
              <div className="hero-avatar">
                {user.avatar ? <img src={user.avatar} alt="Your profile" /> : <span>{user.name.charAt(0).toUpperCase()}</span>}
              </div>
              <h2>{user.name}</h2>
              <p className="muted">{user.email}</p>
              <div className="hero-actions">
                <label className="file-btn">
                  Change Photo
                  <input type="file" accept="image/*" onChange={(e) => setAvatar(e.target.files[0])} />
                </label>
                {user.avatar && (
                  <button className="secondary small-btn" onClick={() => setAvatar(null)}>Remove Photo</button>
                )}
              </div>
            </div>
            {error && <div className="error">{error}</div>}
        <Section
          title="Name"
          fields={[{ key: 'name', label: 'Name', initial: user.name }]}
          button="Update name"
          onSubmit={(v) => save('patch', '/profile/name', v)}
        />
        <Section
          title="Email"
          fields={[{ key: 'email', label: 'New email', type: 'email', initial: user.email }, current]}
          button="Update email"
          onSubmit={(v) => save('patch', '/profile/email', v)}
        />
          </>
        )}
        {tab === 'Security' && (
          <>
        <Section
          title="Password"
          fields={[current, { key: 'password', label: 'New password', type: 'password' }]}
          button="Change password"
          onSubmit={(v) => save('patch', '/profile/password', v)}
        />
        <Section
          title="Delete account (permanent, also deletes your rooms)"
          fields={[current]}
          button="Delete my account"
          danger
          onSubmit={async (v) => {
            await api.delete('/profile', { data: v });
            logout();
          }}
        />
          </>
        )}
        {tab === 'Meetings' && <History />}
      </main>
    </div>
  );
}
