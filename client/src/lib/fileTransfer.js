// File transfer over the WebRTC data channels (Phase 22: sending, Phase 23: receiving,
// Phase 30: end-to-end encryption).
//
// Wire protocol on one data channel (sender -> receiver):
//   1. text  { type: 'file-start', id, meta }
//        meta = encryptText(roomKey, JSON { name, size, mime, chunkSize, totalChunks })
//        so the file name, size and type are not readable on the wire either
//   2. binary frames, each 16 KiB: [ 4 bytes transfer id ][ 4 bytes chunk index ][ encrypted ]
//        encrypted = IV (12) + AES-GCM(chunk) + tag (16). The 8 byte header is authenticated
//        (AAD), so a chunk cannot be moved to another position or another file.
//   3. text  { type: 'file-end', id }
//   or, if the sender gives up:  text { type: 'file-cancel', id }
// The channel is reliable and ordered, so chunks arrive in order and none are lost.
// The room key comes from the invite link (#key=...) and is never sent anywhere.
//
// Sending a big file must not freeze the page or flood the browser's send buffer:
//   - the file is read from disk in blocks (never fully in memory)
//   - before every frame we look at channel.bufferedAmount and wait for the
//     'bufferedamountlow' event when too much data is queued (backpressure)

import { decryptBytes, decryptText, encryptBytes, encryptText, ENCRYPTION_OVERHEAD } from './crypto.js';

export const FRAME_SIZE = 16 * 1024; // size of every binary frame on the wire
const HEADER_SIZE = 8;
export const CHUNK_SIZE = FRAME_SIZE - HEADER_SIZE - ENCRYPTION_OVERHEAD; // file bytes per frame
const READ_BLOCK = CHUNK_SIZE * 16; // read about 256 KB from the file at a time
const HIGH_WATER_MARK = 1024 * 1024; // pause sending when more than 1 MB is queued
const LOW_WATER_MARK = 256 * 1024; // resume when the queue is below 256 KB

// Receivers keep the whole file in memory until it is finished (Phase 23), and phones
// have little memory, so there is a limit.
export const MAX_FILE_SIZE = 50 * 1024 * 1024;

// Chunks of files that are still arriving are kept in memory: limit how much at once
const MAX_INCOMING_TOTAL = 150 * 1024 * 1024;

const MAX_NAME_LENGTH = 120;
const MAX_INCOMING_PER_SENDER = 20;
const MAX_ENTRIES = 60; // finished transfers kept in the list

// ---------- small helpers ----------

// File types we show a preview / "Open" link for. The type is announced by the sender, so we
// only trust a short list; everything else is download-only (never opened inside our page).
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const OPEN_TYPES = new Set([...IMAGE_TYPES, 'application/pdf']);

const cleanMime = (mime) =>
  typeof mime === 'string' && mime.length <= 100 && /^[\w.+-]+\/[\w.+-]+$/.test(mime)
    ? mime.toLowerCase()
    : 'application/octet-stream';

export const formatBytes = (bytes) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

// File names come from other people: remove paths, control characters and keep them short
export const safeFileName = (name) => {
  const base = String(name || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .split(/[\\/]/)
    .pop()
    .trim();
  const cleaned = base || 'file';
  return cleaned.length > MAX_NAME_LENGTH ? cleaned.slice(0, MAX_NAME_LENGTH) : cleaned;
};

export const newTransferId = () => crypto.getRandomValues(new Uint32Array(1))[0];

// The 8 byte header of a frame: transfer id + chunk index. It is sent in the clear (the
// receiver needs it to find the transfer) but authenticated by the encryption.
export function chunkHeader(transferId, index) {
  const header = new Uint8Array(HEADER_SIZE);
  const view = new DataView(header.buffer);
  view.setUint32(0, transferId);
  view.setUint32(4, index);
  return header;
}

export function encodeChunk(header, encrypted) {
  const frame = new Uint8Array(HEADER_SIZE + encrypted.byteLength);
  frame.set(header, 0);
  frame.set(encrypted, HEADER_SIZE);
  return frame.buffer;
}

export function decodeChunk(buffer) {
  if (!buffer || buffer.byteLength < HEADER_SIZE + ENCRYPTION_OVERHEAD) return null;
  const view = new DataView(buffer);
  return {
    transferId: view.getUint32(0),
    index: view.getUint32(4),
    header: new Uint8Array(buffer, 0, HEADER_SIZE),
    encrypted: new Uint8Array(buffer, HEADER_SIZE),
  };
}

const abortError = () => {
  const err = new Error('Cancelled');
  err.name = 'AbortError';
  return err;
};

// Resolves when the channel's send queue has drained below the low-water mark
function waitForDrain(channel, signal) {
  return new Promise((resolve, reject) => {
    if (channel.bufferedAmount <= LOW_WATER_MARK) return resolve();
    const finish = (err) => {
      channel.removeEventListener('bufferedamountlow', onLow);
      channel.removeEventListener('close', onClose);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve();
    };
    const onLow = () => finish();
    const onClose = () => finish(new Error('Connection closed'));
    const onAbort = () => finish(abortError());
    channel.bufferedAmountLowThreshold = LOW_WATER_MARK;
    channel.addEventListener('bufferedamountlow', onLow);
    channel.addEventListener('close', onClose);
    if (signal) signal.addEventListener('abort', onAbort);
  });
}

// Send one file over one data channel, encrypted with the room key.
//   onProgress(sentBytes) is called after every block
//   signal: an AbortSignal, to cancel
// Resolves when the whole file has been handed to the channel.
export async function sendFile(channel, file, { id, key, onProgress, signal } = {}) {
  const check = () => {
    if (signal && signal.aborted) throw abortError();
    if (channel.readyState !== 'open') throw new Error('Connection closed');
  };

  check();
  const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
  const meta = await encryptText(
    key,
    JSON.stringify({
      name: file.name,
      size: file.size,
      mime: file.type || 'application/octet-stream',
      chunkSize: CHUNK_SIZE,
      totalChunks,
    })
  );
  check();
  channel.send(JSON.stringify({ type: 'file-start', id, meta }));

  try {
    let index = 0;
    let sent = 0;
    for (let offset = 0; offset < file.size; offset += READ_BLOCK) {
      check();
      const block = new Uint8Array(await file.slice(offset, offset + READ_BLOCK).arrayBuffer());
      for (let pos = 0; pos < block.length; pos += CHUNK_SIZE) {
        if (channel.bufferedAmount > HIGH_WATER_MARK) await waitForDrain(channel, signal);
        check();
        const piece = block.subarray(pos, pos + CHUNK_SIZE);
        const header = chunkHeader(id, index);
        const encrypted = await encryptBytes(key, piece, header);
        check();
        channel.send(encodeChunk(header, encrypted));
        index += 1;
        sent += piece.byteLength;
      }
      if (onProgress) onProgress(sent);
    }
    check();
    channel.send(JSON.stringify({ type: 'file-end', id }));
  } catch (err) {
    if (err.name === 'AbortError' && channel.readyState === 'open') {
      try {
        channel.send(JSON.stringify({ type: 'file-cancel', id })); // tell the receiver
      } catch {
        /* channel closed meanwhile */
      }
    }
    throw err;
  }
}

// ---------- the object the UI talks to ----------
//
// Keeps the list of outgoing and incoming transfers.
//   new FileTransfer({ getChannels, getKey, onChange })
//     getChannels() -> [{ socketId, name, channel }]   data channels that are open right now
//     getKey() -> CryptoKey | null                     the room key (Phase 30)
//     onChange({ outgoing, incoming })                 called when the lists change
//   sendFiles(files, targetId)  queue files; they are sent one after the other, to everyone
//                               with an open channel, or only to targetId. Returns { errors }
//   cancel(id), clearFinished(), markSeen(), syncPeers(openSocketIds), handleData(msg), destroy()
//   handleData({ from, name, data }) must be fed with every data-channel message.
//
// Incoming files: the chunks are collected in memory; when the last one has arrived they are
// joined into a Blob and the item gets a `url` the user can download.
export default class FileTransfer {
  constructor({ getChannels, getKey, onChange }) {
    this.getChannels = getChannels;
    this.getKey = getKey || (() => null);
    this.onChange = onChange;
    this.active = true;
    this.outgoing = new Map(); // id -> item
    this.incoming = new Map(); // `${socketId}:${id}` -> item
    this.queue = Promise.resolve();
    this.timer = null;
  }

  // ----- list for the UI -----

  snapshot() {
    return {
      outgoing: Array.from(this.outgoing.values()).map((o) => ({
        id: o.id,
        name: o.name,
        size: o.size,
        status: o.status,
        progress: o.progress,
        recipients: o.recipients,
        failed: o.failed,
        error: o.error,
      })),
      incoming: Array.from(this.incoming.values()).map((i) => ({
        key: i.key,
        from: i.from,
        fromName: i.fromName,
        name: i.name,
        size: i.size,
        received: i.received,
        status: i.status,
        error: i.error,
        mime: i.mime,
        url: i.url,
        isImage: IMAGE_TYPES.has(i.mime),
        canOpen: OPEN_TYPES.has(i.mime),
        seen: i.seen,
      })),
    };
  }

  flush() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.active) this.onChange(this.snapshot());
  }

  // Progress changes many times per second: tell the UI at most about 8 times per second
  scheduleFlush() {
    if (this.timer || !this.active) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.active) this.onChange(this.snapshot());
    }, 120);
  }

  // ----- sending -----

  sendFiles(files, targetId = null) {
    const errors = [];
    const list = Array.from(files || []);
    let queued = 0;

    if (!this.getKey()) {
      return { errors: ['No encryption key: open the room with the full invite link first'] };
    }

    if (targetId && !this.getChannels().some((t) => t.socketId === targetId)) {
      return { errors: ['That person is not connected any more'] };
    }

    for (const file of list) {
      if (file.size === 0) {
        errors.push(`"${file.name}" is empty`);
      } else if (file.size > MAX_FILE_SIZE) {
        errors.push(`"${file.name}" is too big (${formatBytes(file.size)}, max ${formatBytes(MAX_FILE_SIZE)})`);
      } else if (this.getChannels().length === 0) {
        errors.push('Nobody to send to: no connected participant with an open data channel');
        break;
      } else {
        const item = {
          id: newTransferId(),
          file,
          name: safeFileName(file.name),
          size: file.size,
          status: 'queued', // queued | sending | done | cancelled | error
          progress: 0,
          recipients: [],
          failed: [],
          error: '',
          targetId, // null = everyone
          controller: new AbortController(),
        };
        this.outgoing.set(item.id, item);
        this.queue = this.queue.then(() => this.run(item));
        queued += 1;
      }
    }

    if (queued) {
      this.trim(this.outgoing);
      this.flush();
    }
    return { errors };
  }

  async run(item) {
    if (!this.active || item.status === 'cancelled') return;

    const targets = this.getChannels().filter((t) => !item.targetId || t.socketId === item.targetId);
    if (targets.length === 0) {
      item.status = 'error';
      item.error = item.targetId ? 'The recipient left' : 'Nobody to send to';
      return this.flush();
    }

    item.status = 'sending';
    item.recipients = targets.map((t) => t.name);
    const sentPer = targets.map(() => 0);
    this.flush();

    const results = await Promise.allSettled(
      targets.map((t, i) =>
        sendFile(t.channel, item.file, {
          id: item.id,
          key: this.getKey(),
          signal: item.controller.signal,
          onProgress: (sent) => {
            sentPer[i] = sent;
            item.progress = sentPer.reduce((a, b) => a + b, 0) / (item.size * targets.length);
            this.scheduleFlush();
          },
        })
      )
    );

    if (item.controller.signal.aborted) {
      item.status = 'cancelled';
    } else {
      item.failed = targets.filter((_t, i) => results[i].status === 'rejected').map((t) => t.name);
      if (item.failed.length === targets.length) {
        item.status = 'error';
        item.error = 'The connection was lost';
      } else {
        item.status = 'done';
        item.progress = 1;
      }
    }
    item.file = null; // let the browser release the file
    this.flush();
  }

  cancel(id) {
    const item = this.outgoing.get(id);
    if (!item || (item.status !== 'queued' && item.status !== 'sending')) return;
    item.controller.abort();
    if (item.status === 'queued') {
      item.status = 'cancelled';
      item.file = null;
      this.flush();
    }
  }

  // ----- receiving -----

  handleData({ from, name, data }) {
    if (typeof data === 'string') return this.handleControl(from, name, data);
    if (data && typeof data.byteLength === 'number') return this.handleChunk(from, data);
    return undefined;
  }

  // Stop receiving a file and free what was collected so far
  failIncoming(item, status, text) {
    item.status = status;
    item.error = text;
    item.chunks = null;
  }

  // Decrypting is asynchronous, but chunks must be handled strictly in the order they arrived
  // (and only after the file's details were decrypted). So every step of one incoming file
  // goes through its own queue (item.chain).
  enqueue(item, step) {
    item.chain = item.chain
      .then(() => (item.status === 'receiving' ? step() : undefined))
      .catch((err) => {
        if (item.status === 'receiving') {
          this.failIncoming(item, 'error', err && err.message ? err.message : 'Could not receive the file');
        }
      })
      .then(() => this.scheduleFlush());
  }

  handleControl(from, senderName, text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'file-start') {
      const validId = Number.isInteger(msg.id) && msg.id >= 0 && msg.id <= 0xffffffff;
      if (!validId || typeof msg.meta !== 'string' || msg.meta.length > 4000) return;

      const key = `${from}:${msg.id}`;
      if (this.incoming.has(key)) return;

      const receiving = Array.from(this.incoming.values()).filter((i) => i.status === 'receiving');
      if (receiving.filter((i) => i.from === from).length >= MAX_INCOMING_PER_SENDER) {
        return; // someone is flooding us
      }
      // The name and size are still encrypted: show a placeholder until they are decrypted
      const item = {
        key,
        from,
        fromName: senderName,
        id: msg.id,
        name: 'Incoming file',
        size: 0,
        mime: 'application/octet-stream',
        received: 0,
        nextIndex: 0,
        chunks: [],
        url: null,
        seen: false,
        status: 'receiving', // receiving | done | cancelled | error
        error: '',
        chain: Promise.resolve(),
      };
      this.incoming.set(key, item);
      this.trim(this.incoming);
      this.flush();

      this.enqueue(item, async () => {
        const roomKey = this.getKey();
        if (!roomKey) throw new Error('No encryption key for this room');
        let meta;
        try {
          meta = JSON.parse(await decryptText(roomKey, msg.meta));
        } catch {
          throw new Error('Could not decrypt the file (different room key?)');
        }
        if (!meta || !Number.isInteger(meta.size) || meta.size <= 0 || typeof meta.name !== 'string') {
          throw new Error('Invalid file details');
        }
        item.name = safeFileName(meta.name);
        item.size = meta.size;
        item.mime = cleanMime(meta.mime);
        const others = Array.from(this.incoming.values()).filter(
          (i) => i !== item && i.status === 'receiving'
        );
        const receivingBytes = others.reduce((sum, i) => sum + i.size, 0);
        if (meta.size > MAX_FILE_SIZE) throw new Error('File is too big');
        if (receivingBytes + meta.size > MAX_INCOMING_TOTAL) throw new Error('Too many files arriving at once');
        this.flush();
      });
      return;
    }

    const item = this.incoming.get(`${from}:${msg.id}`);
    if (!item || item.status !== 'receiving') return;

    if (msg.type === 'file-end') {
      this.enqueue(item, async () => {
        if (item.received === item.size) {
          // All chunks are here: join them into one file
          item.url = URL.createObjectURL(new Blob(item.chunks, { type: item.mime }));
          item.chunks = null;
          item.status = 'done';
        } else {
          this.failIncoming(item, 'error', `Incomplete file (${item.received} of ${item.size} bytes)`);
        }
        this.flush();
      });
    } else if (msg.type === 'file-cancel') {
      this.failIncoming(item, 'cancelled', '');
      this.flush();
    }
  }

  handleChunk(from, buffer) {
    const chunk = decodeChunk(buffer);
    if (!chunk) return;
    const item = this.incoming.get(`${from}:${chunk.transferId}`);
    if (!item || item.status !== 'receiving') return;

    if (chunk.index !== item.nextIndex) {
      this.failIncoming(item, 'error', 'Chunks arrived out of order');
      return this.flush();
    }
    item.nextIndex += 1;

    this.enqueue(item, async () => {
      const roomKey = this.getKey();
      if (!roomKey) throw new Error('No encryption key for this room');
      // The header is the AAD: a chunk that was moved or changed does not decrypt
      const plain = await decryptBytes(roomKey, chunk.encrypted, chunk.header);
      item.received += plain.byteLength;
      if (item.received > item.size) throw new Error('More data than announced');
      item.chunks.push(plain);
    });
    return undefined;
  }

  // A sender whose channel closed in the middle of a file will never finish it
  syncPeers(openSocketIds) {
    const open = new Set(openSocketIds);
    let changed = false;
    this.incoming.forEach((item) => {
      if (item.status === 'receiving' && !open.has(item.from)) {
        this.failIncoming(item, 'error', 'The sender disconnected');
        changed = true;
      }
    });
    if (changed) this.flush();
  }

  // The panel was opened: finished files are no longer "new"
  markSeen() {
    let changed = false;
    this.incoming.forEach((item) => {
      if (item.status === 'done' && !item.seen) {
        item.seen = true;
        changed = true;
      }
    });
    if (changed) this.flush();
  }

  // ----- housekeeping -----

  // Give the memory of a downloadable file back to the browser
  release(item) {
    if (item.url) {
      URL.revokeObjectURL(item.url);
      item.url = null;
    }
  }

  clearFinished() {
    [this.outgoing, this.incoming].forEach((map) => {
      map.forEach((item, key) => {
        if (item.status !== 'queued' && item.status !== 'sending' && item.status !== 'receiving') {
          this.release(item);
          map.delete(key);
        }
      });
    });
    this.flush();
  }

  // Keep the list from growing forever: drop the oldest FINISHED entries
  trim(map) {
    if (map.size <= MAX_ENTRIES) return;
    for (const [key, item] of map) {
      if (map.size <= MAX_ENTRIES) break;
      if (item.status === 'done' || item.status === 'cancelled' || item.status === 'error') {
        this.release(item);
        map.delete(key);
      }
    }
  }

  destroy() {
    this.active = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.outgoing.forEach((item) => item.controller.abort());
    this.incoming.forEach((item) => this.release(item));
  }
}
