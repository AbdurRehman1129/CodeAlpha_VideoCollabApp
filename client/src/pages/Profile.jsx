import ThemeToggle from '../components/ThemeToggle.jsx';
import PasswordInput from '../components/PasswordInput.jsx';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/axios.js';
import { useAuth } from '../context/AuthContext.jsx';

// Prepares a profile photo: a sharp 256px square (crisp even on high-density screens).
// Uses WebP when the browser can make it, steps the quality down only if the file is too big.
const SIZE = 256;
const MAX_CHARS = 80000; // the server accepts up to 90000
const shrink = async (file) => {
  const image = await createImageBitmap(file);
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
  image.close?.();
  let url = '';
  for (const type of ['image/webp', 'image/jpeg']) {
    for (const quality of [0.92, 0.85, 0.75, 0.65]) {
      url = canvas.toDataURL(type, quality);
      if (url.startsWith(`data:${type}`) && url.length <= MAX_CHARS) return url;
    }
  }
  throw new Error('That picture is too detailed, try another one');
};

const Icon = ({ children }) => (
  <svg className="btn-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const icons = {
  Profile: <Icon><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></Icon>,
  Security: <Icon><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></Icon>,
  Meetings: <Icon><rect x="3" y="5" width="13" height="14" rx="2" /><path d="m16 10 5-3v10l-5-3" /></Icon>,
  Back: <Icon><path d="M15 18l-6-6 6-6" /></Icon>,
  Camera: <Icon><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></Icon>,
  Trash: <Icon><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></Icon>,
};

function Section({ title, fields = [], button, danger, onSubmit }) {
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((f) => [f.key, f.initial || ''])));
  const [note, setNote] = useState({});
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setNote({});
    try {
      await onSubmit(values);
      setNote({ ok: 'Saved' });
      setValues((v) => ({ ...v, currentPassword: '', password: '' }));
    } catch (err) {
      setNote({ error: err.response?.data?.message || 'Something went wrong' });
    } finally {
      setBusy(false);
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
      {note.ok && <p className="saved-note">✓ {note.ok}</p>}
      <button className={`btn-anim ${danger ? 'danger' : ''} ${busy ? 'is-busy' : ''}`} disabled={busy}>
        {busy ? <span className="spinner" aria-label="Saving" /> : button}
      </button>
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
          <button key={name} className={`small-btn btn-anim ${filter === name ? '' : 'secondary'}`} onClick={() => setFilter(name)}>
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
  const [uploading, setUploading] = useState(false);
  const current = { key: 'currentPassword', label: 'Current password', type: 'password' };
  const save = async (method, url, data) => {
    const res = await api[method](url, data);
    setUser(res.data.user);
  };
  const setAvatar = async (file) => {
    setError('');
    setUploading(true);
    try {
      await save('put', '/profile/avatar', { avatar: file ? await shrink(file) : '' });
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Could not use that picture');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="dash">
      <aside className="dash-nav">
        <ThemeToggle />
        <Link to="/" className="back-link">{icons.Back}<span>Dashboard</span></Link>
        <div className="nav-tabs" role="tablist">
          {['Profile', 'Security', 'Meetings'].map((name) => (
            <button
              key={name}
              role="tab"
              aria-selected={tab === name}
              className={`nav-tab ${tab === name ? 'active' : ''}`}
              onClick={() => setTab(name)}
            >
              {icons[name]}<span>{name}</span>
            </button>
          ))}
        </div>
      </aside>
      <main className="dash-main">
        <h1>{tab}</h1>
        {tab === 'Profile' && (
          <>
            <div className="card profile-hero">
              <div className="cover" />
              <label className={`hero-avatar ${uploading ? 'is-uploading' : ''}`} title="Change photo">
                {user.avatar ? <img src={user.avatar} alt="Your profile" /> : <span>{user.name.charAt(0).toUpperCase()}</span>}
                <span className="avatar-overlay">{uploading ? <span className="spinner" /> : icons.Camera}</span>
                <input type="file" accept="image/*" disabled={uploading} onChange={(e) => { setAvatar(e.target.files[0]); e.target.value = ''; }} />
              </label>
              <h2>{user.name}</h2>
              <p className="muted">{user.email}</p>
              <div className="hero-actions">
                <label className="file-btn btn-anim">
                  {icons.Camera}{uploading ? 'Uploading...' : user.avatar ? 'Change photo' : 'Upload photo'}
                  <input type="file" accept="image/*" disabled={uploading} onChange={(e) => { setAvatar(e.target.files[0]); e.target.value = ''; }} />
                </label>
                {user.avatar && (
                  <button className="secondary small-btn btn-anim btn-remove" disabled={uploading} onClick={() => setAvatar(null)}>
                    {icons.Trash}Remove
                  </button>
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
