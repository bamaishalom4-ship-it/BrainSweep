import { getSql } from '../api/_db.js';
import { isValidPubKey } from '../api/_licensing.js';
import { generateDashboardToken, hashDashboardToken } from '../api/_analytics.js';
import { loadLocalEnv } from './_env.mjs';

loadLocalEnv();

const pubIdx = process.argv.indexOf('--pub');
const pubKey = pubIdx !== -1 ? (process.argv[pubIdx + 1] || '').trim() : '';
if (!isValidPubKey(pubKey)) {
  console.error('Usage: node scripts/create-dashboard-token.mjs --pub pk_live_...');
  process.exit(1);
}

const sql = getSql();
const pubs = await sql`select id, name from publishers where pub_key = ${pubKey} limit 1`;
if (pubs.length === 0) {
  console.error(`Publisher not found: ${pubKey}`);
  process.exit(1);
}

const rawToken = generateDashboardToken();
const tokenHash = hashDashboardToken(rawToken);
await sql`
  insert into dashboard_tokens (token_hash, publisher_id, label)
  values (${tokenHash}, ${pubs[0].id}, 'cli')
`;

console.log(
  JSON.stringify(
    {
      publisher: pubs[0].name,
      pub_key: pubKey,
      token: rawToken,
      note: 'Save this token now — only its SHA-256 hash is stored.',
    },
    null,
    2
  )
);
