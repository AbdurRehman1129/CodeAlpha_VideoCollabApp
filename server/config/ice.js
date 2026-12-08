// ICE servers for WebRTC (Phase 32): STUN to find your public address, TURN to relay the
// call when two devices cannot reach each other directly (mobile data, strict Wi-Fi).
//
// The list is built here from environment variables and given to logged-in users through
// GET /api/ice-servers, so the TURN password is never written into the frontend code.
//
// Two ways to configure TURN (use one):
//   A) Metered (free tier, 20 GB/month):
//        METERED_DOMAIN=yourapp.metered.live
//        METERED_API_KEY=...
//      The server asks Metered for the current server list and credentials (cached 10 min).
//   B) Any TURN server with a fixed username and password:
//        TURN_URLS=turn:host:80,turn:host:80?transport=tcp,turns:host:443?transport=tcp
//        TURN_USERNAME=...
//        TURN_CREDENTIAL=...
// Optional:  STUN_URLS=stun:stun.l.google.com:19302,...   (comma separated)

const DEFAULT_STUN = ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'];
const CACHE_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;
const URL_PATTERN = /^(stun|stuns|turn|turns):[^\s]+$/i;

const list = (text) =>
  String(text || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

// Keep only well-formed entries (also protects the browser from a bad provider answer)
function clean(servers) {
  const result = [];
  for (const server of Array.isArray(servers) ? servers : []) {
    if (!server || typeof server !== 'object') continue;
    const urls = (Array.isArray(server.urls) ? server.urls : [server.urls]).filter(
      (u) => typeof u === 'string' && u.length < 300 && URL_PATTERN.test(u)
    );
    if (urls.length === 0) continue;
    const entry = { urls: urls.length === 1 ? urls[0] : urls };
    if (/^turns?:/i.test(urls[0])) {
      // TURN needs credentials, otherwise the browser rejects the whole configuration
      if (typeof server.username !== 'string' || typeof server.credential !== 'string') continue;
      entry.username = server.username;
      entry.credential = server.credential;
    }
    result.push(entry);
  }
  return result;
}

const stunServers = () => {
  const custom = list(process.env.STUN_URLS);
  return clean(
    (custom.length ? custom : DEFAULT_STUN).map((url) => ({ urls: url }))
  );
};

function staticTurn() {
  const urls = list(process.env.TURN_URLS);
  const { TURN_USERNAME: username, TURN_CREDENTIAL: credential } = process.env;
  if (urls.length === 0 || !username || !credential) return [];
  return clean([{ urls, username, credential }]);
}

let cache = { at: 0, servers: null };

async function meteredTurn() {
  const domain = String(process.env.METERED_DOMAIN || '').trim().replace(/\/+$/, '');
  const apiKey = process.env.METERED_API_KEY;
  if (!domain || !apiKey) return null; // not configured

  if (cache.servers && Date.now() - cache.at < CACHE_MS) return cache.servers;

  const base = /^https?:\/\//i.test(domain) ? domain : `https://${domain}`;
  try {
    const res = await fetch(`${base}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Metered answered ${res.status}`);
    const servers = clean(await res.json()).filter((s) => /^turns?:/i.test([].concat(s.urls)[0]));
    if (servers.length === 0) throw new Error('Metered returned no TURN servers');
    cache = { at: Date.now(), servers };
    return servers;
  } catch (err) {
    // Never print the URL: it contains the API key
    console.error(`TURN: could not get credentials from Metered: ${err.message}`);
    return cache.servers; // an older answer is better than none (null if there never was one)
  }
}

// -> { iceServers: [...], turn: boolean }   (turn = the list contains a TURN server)
async function getIceServers() {
  const turn = (await meteredTurn()) || staticTurn();
  return { iceServers: [...stunServers(), ...turn], turn: turn.length > 0 };
}

const resetCache = () => {
  cache = { at: 0, servers: null };
};

module.exports = { getIceServers, resetCache, clean };
