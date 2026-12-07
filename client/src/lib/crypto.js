// End-to-end encryption helpers (Phase 28), built on the browser's Web Crypto API.
//
// Algorithm: AES-GCM with a 256-bit key and a fresh random 12-byte IV (nonce) for EVERY
// message. AES-GCM also authenticates the data: a wrong key or a changed byte makes
// decryption fail with an error instead of returning garbage.
//
// Wire format of an encrypted message:  IV (12 bytes) + ciphertext (+16 byte auth tag)
//   - encryptBytes / decryptBytes  work with Uint8Array / ArrayBuffer (file chunks)
//   - encryptText  / decryptText   work with strings; the result is a base64url string
//     that is safe to send through Socket.io, put in JSON, or log.
// The key itself travels as a base64url string (exportKey / importKey), which fits in a URL
// fragment:  /room/abc123#key=<base64url>   (Phase 29).
//
// Needs a secure context (https:// or localhost), like the camera does.

export const IV_BYTES = 12;
const TAG_BYTES = 16;
// Every encrypted message is this many bytes longer than the original
export const ENCRYPTION_OVERHEAD = IV_BYTES + TAG_BYTES;
const KEY_BITS = 256;
const ALGORITHM = 'AES-GCM';

const subtle = () => {
  const api = globalThis.crypto && globalThis.crypto.subtle;
  if (!api) throw new Error('Encryption needs a secure page (https or localhost)');
  return api;
};

// ----- base64url (no + / = characters, so it is safe in URLs) -----

export function bytesToBase64Url(bytes) {
  let binary = '';
  const chunk = 0x8000; // avoid "too many arguments" for big arrays
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(text) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*$/.test(text)) {
    throw new Error('Invalid encrypted data');
  }
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const toBytes = (data) => {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  throw new Error('Expected bytes (Uint8Array or ArrayBuffer)');
};

// ----- keys -----

// A new random room key. Extractable, because the creator must put it into the invite link.
export function generateRoomKey() {
  return subtle().generateKey({ name: ALGORITHM, length: KEY_BITS }, true, ['encrypt', 'decrypt']);
}

// CryptoKey -> base64url string (43 characters)
export async function exportKey(key) {
  const raw = await subtle().exportKey('raw', key);
  return bytesToBase64Url(new Uint8Array(raw));
}

// base64url string -> CryptoKey. Throws for anything that is not a valid 256-bit key.
export async function importKey(text) {
  const raw = base64UrlToBytes(String(text || '').trim());
  if (raw.length !== KEY_BITS / 8) throw new Error('Invalid room key');
  // Not extractable: joiners only need to use the key, never to read it back
  return subtle().importKey('raw', raw, { name: ALGORITHM }, false, ['encrypt', 'decrypt']);
}

// ----- bytes -----

// -> Uint8Array: IV + ciphertext
// aad (optional): extra data that is NOT encrypted but IS authenticated. Decryption only works
// if the receiver passes the same aad. File chunks use it to bind each chunk to its transfer
// id and position, so chunks cannot be swapped, reordered or moved to another file.
export async function encryptBytes(key, data, aad) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const params = aad ? { name: ALGORITHM, iv, additionalData: toBytes(aad) } : { name: ALGORITHM, iv };
  const encrypted = await subtle().encrypt(params, key, toBytes(data));
  const out = new Uint8Array(IV_BYTES + encrypted.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(encrypted), IV_BYTES);
  return out;
}

// Input: what encryptBytes returned. -> Uint8Array. Throws if the key is wrong or the data
// was changed.
export async function decryptBytes(key, data, aad) {
  const bytes = toBytes(data);
  if (bytes.length < ENCRYPTION_OVERHEAD) throw new Error('Encrypted data is too short');
  const iv = bytes.subarray(0, IV_BYTES);
  const params = aad ? { name: ALGORITHM, iv, additionalData: toBytes(aad) } : { name: ALGORITHM, iv };
  try {
    const plain = await subtle().decrypt(params, key, bytes.subarray(IV_BYTES));
    return new Uint8Array(plain);
  } catch {
    throw new Error('Could not decrypt (wrong key or damaged data)');
  }
}

// ----- text -----

// string -> base64url string
export async function encryptText(key, text) {
  const encrypted = await encryptBytes(key, new TextEncoder().encode(String(text)));
  return bytesToBase64Url(encrypted);
}

// base64url string -> string. Throws if the key is wrong or the data was changed.
export async function decryptText(key, encoded) {
  const plain = await decryptBytes(key, base64UrlToBytes(encoded));
  return new TextDecoder().decode(plain);
}
