import { useState } from 'react';

const initial = (name = '?') => name.trim().charAt(0).toUpperCase() || '?';

// Host only: floating card with the people who want to join.
export default function JoinRequests({ requests, onAdmit, onDeny }) {
  const [error, setError] = useState('');
  if (requests.length === 0) return null;

  const run = async (fn, socketId) => {
    const message = await fn(socketId);
    setError(message);
  };

  return (
    <div className="join-requests" role="alert" aria-live="polite">
      <div className="join-requests-head">
        <strong>
          {requests.length === 1 ? 'Someone wants to join' : `${requests.length} people want to join`}
        </strong>
        {requests.length > 1 && (
          <button
            className="small-btn jr-all"
            onClick={() => requests.forEach((r) => run(onAdmit, r.socketId))}
          >
            Admit all
          </button>
        )}
      </div>
      {error && <div className="error jr-error">{error}</div>}
      <ul className="join-requests-list">
        {requests.map((r) => (
          <li key={r.socketId} className="join-request">
            <span className="avatar">{initial(r.name)}</span>
            <span className="p-name">{r.name}</span>
            <button className="small-btn secondary" onClick={() => run(onDeny, r.socketId)}>
              Deny
            </button>
            <button className="small-btn" onClick={() => run(onAdmit, r.socketId)}>
              Admit
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
