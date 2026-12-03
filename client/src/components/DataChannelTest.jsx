import { useEffect, useState } from 'react';

// Phase 21 test box (development only): sends "hello" over the WebRTC data channel to
// everyone and logs what arrives. Shows how many data channels are open.
// Hidden in a production build (import.meta.env.DEV is false there).
export default function DataChannelTest({ peers, broadcastData, onData }) {
  const [log, setLog] = useState([]);

  const add = (line) => setLog((prev) => [...prev.slice(-7), { id: `${Date.now()}-${Math.random()}`, line }]);

  useEffect(
    () =>
      onData(({ from, name, data }) => {
        let text = typeof data === 'string' ? data : `[binary ${data.byteLength} bytes]`;
        try {
          const msg = JSON.parse(data);
          if (msg && msg.type === 'test') text = msg.text;
        } catch {
          /* not JSON, show as it is */
        }
        console.log('[datachannel] received from', name, from, ':', text);
        add(`${name}: ${text}`);
      }),
    [onData]
  );

  if (!import.meta.env.DEV) return null;

  const open = peers.filter((p) => p.channelState === 'open').length;

  const sendHello = () => {
    const { sent, total } = broadcastData(JSON.stringify({ type: 'test', text: 'hello', ts: Date.now() }));
    add(total === 0 ? 'Nobody else is in the room' : `You sent "hello" to ${sent} of ${total}`);
  };

  return (
    <div className="dc-test">
      <h4>Data channel test</h4>
      <p className="muted small-text">
        Channels open: {open} of {peers.length}
      </p>
      <button className="secondary small-btn" onClick={sendHello}>
        Send "hello"
      </button>
      <ul className="dc-log">
        {log.map((item) => (
          <li key={item.id}>{item.line}</li>
        ))}
      </ul>
    </div>
  );
}
