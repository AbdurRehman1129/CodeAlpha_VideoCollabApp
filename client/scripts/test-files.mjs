// Phase 30 test:  npm run test:files   (inside client/)
// Sends files through FileTransfer over fake data channels and checks that
//  - the file arrives intact with the right key
//  - nothing readable (file name, file content) appears on the "wire"
//  - a wrong key, a changed chunk and swapped chunks are all rejected
import { webcrypto } from 'node:crypto';
import FileTransfer, { CHUNK_SIZE, FRAME_SIZE } from '../src/lib/fileTransfer.js';
import { generateRoomKey } from '../src/lib/crypto.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;

let failed = 0;
const check = (name, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} - ${name}`);
  if (!cond) failed++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await wait(10);
  }
  return false;
};

// A fake data channel: everything sent is recorded and handed to `deliver` (async, in order)
function fakeChannel(deliver, wire, tamper) {
  const ch = new EventTarget();
  ch.readyState = 'open';
  ch.bufferedAmount = 0;
  ch.send = (data) => {
    let out = data;
    if (typeof data !== 'string') out = data.slice(0); // copy the ArrayBuffer
    wire.push(out);
    if (tamper) out = tamper(out);
    if (out) queueMicrotask(() => deliver(out));
  };
  return ch;
}

// Sender "A" -> receiver "B". Returns both transfers and the recorded wire traffic.
function pair({ senderKey, receiverKey, tamper }) {
  const wire = [];
  const states = { a: null, b: null };
  const b = new FileTransfer({ getChannels: () => [], getKey: () => receiverKey, onChange: (s) => (states.b = s) });
  const channel = fakeChannel((data) => b.handleData({ from: 'A', name: 'Alice', data }), wire, tamper);
  const a = new FileTransfer({
    getChannels: () => [{ socketId: 'B', name: 'Bob', channel }],
    getKey: () => senderKey,
    onChange: (s) => (states.a = s),
  });
  return { a, b, wire, states };
}

const makeFile = (name, bytes, type) => new File([bytes], name, { type });
const incoming = (states) => (states.b ? states.b.incoming[0] : null);

const key = await generateRoomKey();
const other = await generateRoomKey();

console.log(`frame size ${FRAME_SIZE}, file bytes per frame ${CHUNK_SIZE}`);
check('every frame fits in 16 KiB', CHUNK_SIZE + 8 + 28 === FRAME_SIZE);

// ---- 1. normal transfer (5 MB, recognisable content so we can look for it on the wire)
{
  const pattern = new TextEncoder().encode('TOP-SECRET-CONTENT-');
  const data = new Uint8Array(5 * 1024 * 1024);
  for (let i = 0; i < data.length; i++) data[i] = pattern[i % pattern.length];
  const { a, b, wire, states } = pair({ senderKey: key, receiverKey: key });
  const res = a.sendFiles([makeFile('payroll-2026.pdf', data, 'application/pdf')]);
  check('sendFiles accepted the file', res.errors.length === 0);
  const done = await until(() => incoming(states) && incoming(states).status === 'done');
  const item = incoming(states);
  check('5 MB file arrives (status done)', done);
  check('file name and size were decrypted correctly', !!item && item.name === 'payroll-2026.pdf' && item.size === data.length);
  const blob = await (await fetch(item.url)).blob();
  const got = new Uint8Array(await blob.arrayBuffer());
  check('file content is identical', got.length === data.length && got.every((v, i) => v === data[i]));

  const frames = wire.filter((m) => typeof m !== 'string');
  const texts = wire.filter((m) => typeof m === 'string');
  const asString = (buf) => Buffer.from(buf).toString('latin1');
  check('no frame contains the file content', frames.every((f) => !asString(f).includes('TOP-SECRET')));
  check('control messages do not contain the file name', texts.every((t) => !t.includes('payroll') && !t.includes('pdf')));
  check('every frame is at most 16 KiB', frames.every((f) => f.byteLength <= FRAME_SIZE));
  check('chunks are not all identical (random IV per chunk)', new Set(frames.slice(0, 20).map((f) => asString(f))).size === 20);
  a.destroy(); b.destroy();
}

// ---- 2. wrong key at the receiver
{
  const { a, b, states } = pair({ senderKey: key, receiverKey: other });
  a.sendFiles([makeFile('x.txt', new Uint8Array(50000).fill(7), 'text/plain')]);
  await until(() => incoming(states) && incoming(states).status !== 'receiving');
  check('wrong key: the receiver refuses the file', incoming(states)?.status === 'error');
  check('wrong key: no download link', !incoming(states)?.url);
  a.destroy(); b.destroy();
}

// ---- 3. receiver without any key
{
  const { a, b, states } = pair({ senderKey: key, receiverKey: null });
  a.sendFiles([makeFile('x.txt', new Uint8Array(50000).fill(7), 'text/plain')]);
  await until(() => incoming(states) && incoming(states).status !== 'receiving');
  check('no key: the receiver refuses the file', incoming(states)?.status === 'error');
  a.destroy(); b.destroy();
}

// ---- 4. sender without a key cannot send
{
  const { a, b } = pair({ senderKey: null, receiverKey: key });
  const res = a.sendFiles([makeFile('x.txt', new Uint8Array(10), 'text/plain')]);
  check('no key: sending is blocked with a message', res.errors.length === 1 && /key/i.test(res.errors[0]));
  a.destroy(); b.destroy();
}

// ---- 5. a chunk is changed on the wire
{
  let n = 0;
  const tamper = (data) => {
    if (typeof data === 'string') return data;
    n += 1;
    if (n === 3) new Uint8Array(data)[100] ^= 1; // flip one bit in the third frame
    return data;
  };
  const { a, b, states } = pair({ senderKey: key, receiverKey: key, tamper });
  a.sendFiles([makeFile('x.bin', new Uint8Array(200000).fill(9), 'application/octet-stream')]);
  await until(() => incoming(states) && incoming(states).status !== 'receiving');
  check('a changed chunk is detected', incoming(states)?.status === 'error' && !incoming(states)?.url);
  a.destroy(); b.destroy();
}

// ---- 6. two chunks swap places (headers stay, payloads swap): the header is authenticated
{
  const held = [];
  const tamper = (data) => {
    if (typeof data === 'string') return data;
    const view = new DataView(data);
    const index = view.getUint32(4);
    if (index === 1) { held.push(data); return null; } // hold back chunk 1
    if (index === 2 && held.length) {
      // give chunk 2 chunk 1's index header, i.e. a replayed/moved chunk
      const moved = held.pop();
      return [moved, data];
    }
    return data;
  };
  // deliver arrays as two frames, in swapped order, but with the headers exchanged
  const wire = [];
  const states = {};
  const b = new FileTransfer({ getChannels: () => [], getKey: () => key, onChange: (s) => (states.b = s) });
  const deliver = (out) => {
    if (Array.isArray(out)) {
      const [c1, c2] = out.map((x) => new Uint8Array(x));
      const h1 = c1.slice(0, 8);
      const h2 = c2.slice(0, 8);
      const swapped1 = new Uint8Array(c1); swapped1.set(h2, 0); // payload of chunk 1 under header 2
      const swapped2 = new Uint8Array(c2); swapped2.set(h1, 0);
      b.handleData({ from: 'A', name: 'Alice', data: swapped2.buffer }); // header 1 + payload 2
      b.handleData({ from: 'A', name: 'Alice', data: swapped1.buffer }); // header 2 + payload 1
    } else {
      b.handleData({ from: 'A', name: 'Alice', data: out });
    }
  };
  const channel = fakeChannel(deliver, wire, tamper);
  const a = new FileTransfer({ getChannels: () => [{ socketId: 'B', name: 'Bob', channel }], getKey: () => key, onChange: () => {} });
  a.sendFiles([makeFile('y.bin', new Uint8Array(100000).fill(5), 'application/octet-stream')]);
  await until(() => states.b && states.b.incoming[0] && states.b.incoming[0].status !== 'receiving');
  check('swapped chunks are rejected (header is authenticated)', states.b?.incoming[0]?.status === 'error');
  a.destroy(); b.destroy();
}

console.log(failed === 0 ? '\nAll checks passed' : `\n${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
