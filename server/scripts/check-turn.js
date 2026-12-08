// Checks YOUR real TURN settings from server/.env:  npm run check:turn
// Asks Metered (or reads the static settings) exactly like the server does, and prints what
// it found. Passwords and keys are never printed.
require('dotenv').config();
const { getIceServers } = require('../config/ice');

const host = (url) => String(url).replace(/^(stun|stuns|turn|turns):/i, '').split('?')[0];

(async () => {
  const usesMetered = !!(process.env.METERED_DOMAIN && process.env.METERED_API_KEY);
  const usesStatic = !!(process.env.TURN_URLS && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL);
  console.log(
    `Source: ${usesMetered ? `Metered (${process.env.METERED_DOMAIN})` : usesStatic ? 'static TURN_* settings' : 'none configured'}`
  );

  const { iceServers, turn } = await getIceServers();
  iceServers.forEach((s) => {
    [].concat(s.urls).forEach((u) =>
      console.log(`  ${/^turns?:/i.test(u) ? 'TURN' : 'STUN'}  ${u.split(':')[0]}://${host(u)}${/transport=tcp/.test(u) ? '  (tcp)' : ''}`)
    );
  });

  if (turn) {
    console.log('\nOK: TURN servers are available. Open a room with ?relay=1 to prove a call uses them.');
    process.exit(0);
  }
  console.log('\nNO TURN: only STUN servers were found.');
  if (usesMetered) {
    console.log('Metered was configured, so it did not answer correctly. Look for a "TURN:" error line above.');
    console.log('A 401 means the API key is wrong OR EXPIRED (a credential created with expiryInSeconds stops working).');
  } else {
    console.log('Set METERED_DOMAIN + METERED_API_KEY, or TURN_URLS + TURN_USERNAME + TURN_CREDENTIAL, in server/.env.');
  }
  process.exit(1);
})();
