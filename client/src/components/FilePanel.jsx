import { useRef, useState } from 'react';
import { formatBytes, MAX_FILE_SIZE } from '../lib/fileTransfer.js';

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
  openChannelCount,
  onSend,
  onCancel,
  onClear,
}) {
  const [errors, setErrors] = useState([]);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef(null);

  const send = (fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    setErrors(onSend(files).errors || []);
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
        <button className="secondary small-btn" onClick={onClose} aria-label="Close files">
          Close
        </button>
      </div>

      <div className="file-body">
        <input ref={inputRef} type="file" multiple hidden onChange={onPick} />
        <button onClick={() => inputRef.current && inputRef.current.click()}>Choose files to send</button>
        <p className="muted small-text">
          Sent directly to everyone in the room ({openChannelCount} connected), never through the
          server. Max {formatBytes(MAX_FILE_SIZE)} per file. You can also drop files here.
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
            <div className={`small-text ${f.status === 'error' ? 'file-fail' : 'muted'}`}>
              {incomingText(f)}
            </div>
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
