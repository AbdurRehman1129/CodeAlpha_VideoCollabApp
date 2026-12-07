import { useRef, useState } from 'react';
import { formatBytes, MAX_FILE_SIZE } from '../lib/fileTransfer.js';
import { LockIcon } from './icons.jsx';

const percent = (value, total) => (total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0);

function Bar({ value }) {
  return (
    <div className="file-bar" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <div className="file-bar-fill" style={{ width: `${value}%` }} />
    </div>
  );
}

function outgoingText(f) {
  switch (f.status) {
    case 'queued':
      return 'Waiting...';
    case 'sending':
      return `Sending to ${f.recipients.join(', ')} - ${percent(f.progress, 1)}%`;
    case 'done':
      return f.failed.length
        ? `Sent. Failed for: ${f.failed.join(', ')}`
        : `Sent to ${f.recipients.join(', ')}`;
    case 'cancelled':
      return 'Cancelled';
    default:
      return f.error || 'Failed';
  }
}

function incomingText(f) {
  switch (f.status) {
    case 'receiving':
      return `Receiving from ${f.fromName} - ${percent(f.received, f.size)}%`;
    case 'done':
      return `Received from ${f.fromName}`;
    case 'cancelled':
      return `${f.fromName} cancelled`;
    default:
      return f.error || 'Failed';
  }
}

// File sharing panel: choose files (or drop them) to send to everyone in the room,
// see progress of sending and receiving.
export default function FilePanel({
  open,
  onClose,
  outgoing,
  incoming,
  recipients,
  onSend,
  onCancel,
  onClear,
}) {
  const [errors, setErrors] = useState([]);
  const [target, setTarget] = useState('all'); // 'all' or a socket id
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef(null);

  // If the chosen person left, go back to "Everyone"
  const effectiveTarget = recipients.some((r) => r.id === target) ? target : 'all';

  const send = (fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    setErrors(onSend(files, effectiveTarget === 'all' ? null : effectiveTarget).errors || []);
  };

  const onPick = (e) => {
    send(e.target.files);
    e.target.value = ''; // picking the same file again must work
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    send(e.dataTransfer.files);
  };

  const hasFinished = [...outgoing, ...incoming].some(
    (f) => f.status !== 'queued' && f.status !== 'sending' && f.status !== 'receiving'
  );

  return (
    <aside
      className={`chat-panel file-panel ${open ? 'open' : ''} ${dragging ? 'dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <div className="chat-header">
        <h3>Files</h3>
        <span className="e2e-label" title="Files are encrypted in your browser before they are sent">
          <LockIcon size={14} /> End-to-end encrypted
        </span>
        <button className="secondary small-btn" onClick={onClose} aria-label="Close files">
          Close
        </button>
      </div>

      <div className="file-body">
        <input ref={inputRef} type="file" multiple hidden onChange={onPick} />
        <button onClick={() => inputRef.current && inputRef.current.click()}>Choose files to send</button>
        <label className="file-target">
          <span className="muted small-text">Send to</span>
          <select value={effectiveTarget} onChange={(e) => setTarget(e.target.value)}>
            <option value="all">Everyone ({recipients.length} connected)</option>
            {recipients.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        <p className="muted small-text">
          Files go directly to the other person's device, never through the server. Max{' '}
          {formatBytes(MAX_FILE_SIZE)} per file. You can also drop files here.
        </p>

        {errors.map((text) => (
          <div className="error" key={text}>
            {text}
          </div>
        ))}

        {outgoing.length === 0 && incoming.length === 0 && (
          <p className="muted small-text chat-empty">No files yet.</p>
        )}

        {[...outgoing].reverse().map((f) => (
          <div className="file-item" key={f.id}>
            <div className="file-row">
              <strong className="file-name">{f.name}</strong>
              <span className="muted small-text">{formatBytes(f.size)}</span>
            </div>
            {(f.status === 'sending' || f.status === 'queued') && (
              <>
                <Bar value={percent(f.progress, 1)} />
                <button className="secondary small-btn file-cancel" onClick={() => onCancel(f.id)}>
                  Cancel
                </button>
              </>
            )}
            <div className={`small-text ${f.status === 'error' ? 'file-fail' : 'muted'}`}>
              {outgoingText(f)}
            </div>
          </div>
        ))}

        {[...incoming].reverse().map((f) => (
          <div className="file-item incoming" key={f.key}>
            <div className="file-row">
              <strong className="file-name">{f.name}</strong>
              <span className="muted small-text">{formatBytes(f.size)}</span>
            </div>
            {f.status === 'receiving' && <Bar value={percent(f.received, f.size)} />}
            {f.status === 'done' && f.isImage && (
              <img className="file-thumb" src={f.url} alt={f.name} />
            )}
            <div className={`small-text ${f.status === 'error' ? 'file-fail' : 'muted'}`}>
              {incomingText(f)}
            </div>
            {f.status === 'done' && f.url && (
              <div className="file-actions">
                <a className="file-link" href={f.url} download={f.name}>
                  Download
                </a>
                {f.canOpen && (
                  <a className="file-link secondary" href={f.url} target="_blank" rel="noopener noreferrer">
                    Open
                  </a>
                )}
              </div>
            )}
          </div>
        ))}

        {hasFinished && (
          <button className="secondary small-btn" onClick={onClear}>
            Clear finished
          </button>
        )}
      </div>
    </aside>
  );
}
