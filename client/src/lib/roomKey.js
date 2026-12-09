// Room key helpers (Phase 29).
// The key lives in the URL FRAGMENT:  https://site/room/abc-defg-hij#key=<43 characters>
// Browsers never send the fragment to a server (not in the request, not in the Referer),
// so the backend can relay chat and files but cannot read them.

// Pulls the key out of a pasted invite link / "#key=..." / a bare key. Returns '' if none.
export function extractKeyText(input) {
  const value = String(input || '').trim();
  const match = value.match(/[#&?]?key=([A-Za-z0-9_-]+)/);
  if (match) return match[1];
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : '';
}

// The same key is remembered for this tab (sessionStorage), so leaving the room and coming
// back, or opening the room without the full link, still works. It disappears with the tab.
const storageKey = (roomId) => `vc:roomKey:${roomId}`;

export function loadStoredKey(roomId) {
  try {
    return sessionStorage.getItem(storageKey(roomId)) || '';
  } catch {
    return '';
  }
}

export function storeKey(roomId, keyText) {
  try {
    sessionStorage.setItem(storageKey(roomId), keyText);
  } catch {
    /* storage blocked: the URL fragment still carries the key */
  }
}

// Make sure the address bar contains the key, so "Copy link" always gives a full invite
export function forgetStoredKey(roomId) {
  try {
    sessionStorage.removeItem(storageKey(roomId));
  } catch {
    /* nothing to forget */
  }
}

export function putKeyInUrl(keyText) {
  if (extractKeyText(window.location.hash) === keyText) return;
  const { pathname, search } = window.location;
  window.history.replaceState(window.history.state, '', `${pathname}${search}#key=${keyText}`);
}

export const buildInviteLink = (roomId, keyText) =>
  `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}/room/${roomId}${keyText ? `#key=${keyText}` : ''}`;
