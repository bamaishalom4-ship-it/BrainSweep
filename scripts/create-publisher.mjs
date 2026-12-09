import { getSql } from '../api/_db.js';
import { generatePubKey, normalizeDomain } from '../api/_licensing.js';
import { loadLocalEnv } from './_env.mjs';

loadLocalEnv();

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      out[key] = 'true';
    } else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const name = (args.name || '').trim();
const email = (args.email || '').trim().toLowerCase();
const plan = (args.plan || 'free').trim().toLowerCase();
const envMode = (args.env || 'live').trim().toLowerCase() === 'test' ? 'test' : 'live';
const allowLocalhost = args['allow-localhost'] === 'true';
const rawDomains = (args.domains || '')
  .split(',')
  .map((d) => normalizeDomain(d))
  .filter(Boolean);

if (!name || !email || !['free', 'pro', 'business'].includes(plan)) {
  console.error(
    'Usage: node scripts/create-publisher.mjs --name "Site Name" --email "owner@site.com" --plan free|pro|business --domains a.com,b.com [--env test|live] [--allow-localhost]'
  );
  process.exit(1);
}

const sql = getSql();
const pubKey = generatePubKey(envMode);

const inserted = await sql`
  insert into publishers (pub_key, name, contact_email, plan, allow_localhost)
  values (${pubKey}, ${name}, ${email}, ${plan}, ${allowLocalhost})
  returning id, pub_key, plan, status
`;

const pub = inserted[0];
for (const domain of rawDomains) {
  await sql`
    insert into publisher_domains (publisher_id, domain)
    values (${pub.id}, ${domain})
    on conflict do nothing
  `;
}

console.log(JSON.stringify({ id: pub.id, pub_key: pub.pub_key, plan: pub.plan, domains: rawDomains }, null, 2));
