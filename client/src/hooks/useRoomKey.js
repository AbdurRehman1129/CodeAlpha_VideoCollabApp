import { useCallback, useEffect, useState } from 'react';
import { importKey } from '../lib/crypto.js';
import { extractKeyText, loadStoredKey, putKeyInUrl, storeKey } from '../lib/roomKey.js';

// The encryption key of the room I am in (Phase 29).
//   status: 'loading' | 'ready' | 'missing' (no key in the link) | 'invalid' (key is damaged)
//   key:     CryptoKey (null until ready)
//   keyText: the same key as text (for the invite link)
//   setKeyFromInput(text) -> Promise<{ ok, message? }>   paste an invite link or a key
// Order: the link's #key=... first, then the key remembered for this tab.
export default function useRoomKey(roomId) {
  const [state, setState] = useState({ status: 'loading', key: null, keyText: '' });

  const accept = useCallback(
    async (keyText) => {
      const key = await importKey(keyText); // throws for anything that is not a valid key
      storeKey(roomId, keyText);
      putKeyInUrl(keyText);
      setState({ status: 'ready', key, keyText });
    },
    [roomId]
  );

  useEffect(() => {
    let active = true;
    setState({ status: 'loading', key: null, keyText: '' });

    const fromLink = extractKeyText(window.location.hash);
    const candidates = [fromLink, loadStoredKey(roomId)].filter(Boolean);

    (async () => {
      for (const keyText of candidates) {
        try {
          const key = await importKey(keyText);
          if (!active) return;
          storeKey(roomId, keyText);
          putKeyInUrl(keyText);
          setState({ status: 'ready', key, keyText });
          return;
        } catch {
          /* try the next candidate */
        }
      }
      if (!active) return;
      const hasBrokenKey = /key=/.test(window.location.hash);
      setState({ status: hasBrokenKey ? 'invalid' : 'missing', key: null, keyText: '' });
    })();

    return () => {
      active = false;
    };
  }, [roomId]);

  const setKeyFromInput = useCallback(
    async (input) => {
      const keyText = extractKeyText(input);
      if (!keyText) return { ok: false, message: 'Paste the full invite link (it ends with #key=...)' };
      try {
        await accept(keyText);
        return { ok: true };
      } catch (err) {
        return { ok: false, message: err.message || 'That key is not valid' };
      }
    },
    [accept]
  );

  return { ...state, setKeyFromInput };
}
