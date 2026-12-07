// Phase 28 test:  npm run test:crypto   (run inside client/, uses Node's built-in Web Crypto)
import {
  decryptBytes, decryptText, encryptBytes, encryptText, exportKey, generateRoomKey, importKey,
} from '../src/lib/crypto.js';

let failed = 0;
const check = (name, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} - ${name}`);
  if (!cond) failed++;
};
const throws = async (fn) => { try { await fn(); return false; } catch { return true; } };

const key = await generateRoomKey();
const text = 'Hello 👋 secret — ñ 日本語';
const enc = await encryptText(key, text);
check('text round trip (emoji and non-Latin characters)', (await decryptText(key, enc)) === text);
check('ciphertext is a URL-safe string', /^[A-Za-z0-9_-]+$/.test(enc) && !enc.includes('Hello'));
check('same text encrypts differently each time (random IV)', enc !== (await encryptText(key, text)));
check('empty string works', (await decryptText(key, await encryptText(key, ''))) === '');

const bytes = new Uint8Array(100000).map((_, i) => i % 251);
const encBytes = await encryptBytes(key, bytes);
const back = await decryptBytes(key, encBytes);
check('bytes round trip (100 KB)', back.length === bytes.length && back.every((v, i) => v === bytes[i]));
check('ciphertext = 12 byte IV + data + 16 byte tag', encBytes.length === 12 + bytes.length + 16);
check('ArrayBuffer input works', (await decryptBytes(key, await encryptBytes(key, bytes.buffer))).length === bytes.length);

const other = await generateRoomKey();
check('wrong key fails (text)', await throws(() => decryptText(other, enc)));
check('wrong key fails (bytes)', await throws(() => decryptBytes(other, encBytes)));
const tampered = encBytes.slice();
tampered[40] ^= 1;
check('changed byte is detected', await throws(() => decryptBytes(key, tampered)));
check('garbage input fails cleanly', await throws(() => decryptText(key, 'not valid!!')) && await throws(() => decryptBytes(key, new Uint8Array(5))));

const exported = await exportKey(key);
check('exported key is 43 URL-safe characters', /^[A-Za-z0-9_-]{43}$/.test(exported));
const imported = await importKey(exported);
check('imported key decrypts what the original encrypted', (await decryptText(imported, enc)) === text);
check('invalid keys are rejected', await throws(() => importKey('abc')) && await throws(() => importKey('')) && await throws(() => importKey('!'.repeat(43))));

// additional authenticated data (used by file chunks)
const aad = new Uint8Array([0, 0, 0, 7, 0, 0, 0, 1]);
const withAad = await encryptBytes(key, bytes, aad);
check('AAD: decrypts with the same AAD', (await decryptBytes(key, withAad, aad)).length === bytes.length);
check('AAD: fails with different AAD', await throws(() => decryptBytes(key, withAad, new Uint8Array([0, 0, 0, 7, 0, 0, 0, 2]))));
check('AAD: fails without AAD', await throws(() => decryptBytes(key, withAad)));

console.log(failed === 0 ? '\nAll checks passed' : `\n${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
