import { useAuth } from '../context/AuthContext.jsx';

// Placeholder: room create/join is added in Phase 4
export default function Lobby() {
  const { user, logout } = useAuth();

  return (
    <div className="center-screen">
      <div className="card">
        <h1>Hello, {user.name}</h1>
        <p className="muted">{user.email}</p>
        <p>You are logged in. Room creation comes in the next phase.</p>
        <button className="secondary" onClick={logout}>
          Log out
        </button>
      </div>
    </div>
  );
}
