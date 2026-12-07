import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LockIcon } from './icons.jsx';

const MAX_LENGTH = 1000;
const DRAWER_QUERY = '(max-width: 900px), (orientation: portrait)';
// Phones and tablets (touch screens) have no Shift key: there Enter makes a new line and the
// Send button sends. On a laptop Enter sends and Shift+Enter makes a new line.
const isTouchDevice = () => window.matchMedia('(pointer: coarse)').matches;

const formatTime = (ts) =>
  new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

// Phones: the panel covers the screen. iOS does not shrink the page when the keyboard opens,
// so we follow the visual viewport to keep the input box above the keyboard.
function useDrawerStyle(open) {
  const [style, setStyle] = useState(undefined);

  useEffect(() => {
    if (!open) return undefined;
    const vv = window.visualViewport;
    const mq = window.matchMedia(DRAWER_QUERY);
    const update = () => {
      if (!mq.matches || !vv) return setStyle(undefined);
      setStyle({ top: vv.offsetTop, height: vv.height, bottom: 'auto' });
    };
    update();
    if (vv) {
      vv.addEventListener('resize', update);
      vv.addEventListener('scroll', update);
    }
    window.addEventListener('resize', update);
    return () => {
      if (vv) {
        vv.removeEventListener('resize', update);
        vv.removeEventListener('scroll', update);
      }
      window.removeEventListener('resize', update);
    };
  }, [open]);

  return style;
}

// Text chat of the room. Stays mounted while closed so the scroll position survives.
// labelFor(msg) returns the sender name to show (adds a short id when two people share a name).
// Phase 29: messages are end-to-end encrypted. keyStatus is 'loading' | 'ready' | 'missing' |
// 'invalid'; without a key the user can paste the invite link (onSetKey) but not send.
export default function ChatPanel({ open, messages, onSend, onClose, labelFor, keyStatus, onSetKey }) {
  const [keyInput, setKeyInput] = useState('');
  const [keyError, setKeyError] = useState('');
  const hasKey = keyStatus === 'ready';
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const nearBottomRef = useRef(true);
  const drawerStyle = useDrawerStyle(open);
  const [touch] = useState(isTouchDevice);

  // Follow new messages, unless the reader scrolled up to read older ones.
  // Always follow my own messages.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el || !open) return;
    const last = messages[messages.length - 1];
    if (nearBottomRef.current || (last && last.mine)) el.scrollTop = el.scrollHeight;
  }, [messages, open]);

  // Opening the panel: jump to the newest message and focus the input (laptop only,
  // so the phone keyboard does not pop up by itself)
  useEffect(() => {
    if (!open) return;
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    nearBottomRef.current = true;
    if (!window.matchMedia(DRAWER_QUERY).matches && inputRef.current) inputRef.current.focus();
  }, [open]);

  const onScroll = () => {
    const el = listRef.current;
    if (el) nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const submitKey = async (e) => {
    e.preventDefault();
    const res = await onSetKey(keyInput);
    if (res.ok) {
      setKeyInput('');
      setKeyError('');
    } else {
      setKeyError(res.message);
    }
  };

  const submit = async (e) => {
    if (e) e.preventDefault();
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    setError('');
    const res = await onSend(value);
    setSending(false);
    if (res.ok) {
      setText('');
      if (inputRef.current) inputRef.current.focus();
    } else {
      setError(res.message || 'Could not send the message'); // keep the text so nothing is lost
    }
  };
  // The box grows with the text (up to the CSS max-height)
  // It must also run when the panel is (re)opened: while the panel is closed it is hidden and
  // the browser reports a height of 0, which used to leave a tiny box until the next keystroke.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el || !open) return;
    el.style.height = 'auto';
    const height = el.scrollHeight;
    el.style.height = height > 0 ? `${Math.min(height, 120)}px` : '';
  }, [text, open, hasKey]);

  const onKeyDown = (e) => {
    if (touch) return; // phones: Enter = new line, use the Send button
    // Laptop: Enter sends, Shift+Enter makes a new line
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
  };

  return (
    <aside className={`chat-panel ${open ? 'open' : ''}`} style={open ? drawerStyle : undefined}>
      <div className="chat-header">
        <h3>Chat</h3>
        {hasKey && (
          <span className="e2e-label" title="Only the people in this room can read these messages">
            <LockIcon size={14} /> End-to-end encrypted
          </span>
        )}
        <button className="secondary small-btn" onClick={onClose} aria-label="Close chat">
          Close
        </button>
      </div>

      {!hasKey && keyStatus !== 'loading' && (
        <form className="key-missing" onSubmit={submitKey}>
          <p className="small-text">
            <LockIcon size={14} />{' '}
            {keyStatus === 'invalid'
              ? 'The key in this link is damaged.'
              : 'This link has no encryption key.'}{' '}
            Chat is end-to-end encrypted, so ask the room creator for the full invite link (it ends
            with <code>#key=...</code>) and paste it here.
          </p>
          <input
            type="text"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            placeholder="Paste the invite link"
            aria-label="Invite link with key"
          />
          {keyError && <div className="error">{keyError}</div>}
          <button type="submit" disabled={!keyInput.trim()}>
            Use this key
          </button>
        </form>
      )}

      <div className="chat-list" ref={listRef} onScroll={onScroll}>
        {messages.length === 0 && (
          <p className="muted small-text chat-empty">
            No messages yet. Messages are encrypted in your browser, so even the server cannot read
            them. They are only visible while you are in the room; people who join later will not
            see earlier messages.
          </p>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`chat-msg ${m.mine ? 'mine' : ''}`}>
            <div className="chat-meta">
              <strong>{m.mine ? 'You' : labelFor(m)}</strong>
              <span>{formatTime(m.ts)}</span>
            </div>
            {m.state === 'ok' ? (
              <div className="chat-text">{m.text}</div>
            ) : (
              <div className="chat-text chat-locked">
                {m.state === 'pending' && hasKey
                  ? 'Decrypting...'
                  : 'Encrypted message: cannot be read with this key'}
              </div>
            )}
          </div>
        ))}
      </div>

      {error && <div className="error chat-error">{error}</div>}

      <form className="chat-form" onSubmit={submit}>
        <textarea
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          maxLength={MAX_LENGTH}
          disabled={!hasKey}
          rows={1}
          enterKeyHint={touch ? 'enter' : 'send'}
          placeholder={
            !hasKey ? 'Add the key to chat' : touch ? 'Type a message' : 'Type a message (Enter to send)'
          }
          aria-label="Message"
        />
        <button type="submit" disabled={!hasKey || sending || !text.trim()}>
          Send
        </button>
      </form>
    </aside>
  );
}
