import { getSql } from '../api/_db.js';
import { isValidPubKey, normalizeDomain } from '../api/_licensing.js';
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
const pubKey = (args.pub || '').trim();
if (!isValidPubKey(pubKey)) {
  console.error(
    'Usage: node scripts/update-publisher.mjs --pub pk_... [--plan free|pro|business] [--status active|suspended] [--domains a.com,b.com] [--allow-localhost true|false]'
  );
  process.exit(1);
}

const sql = getSql();
const found = await sql`select id, plan, status, allow_localhost from publishers where pub_key = ${pubKey} limit 1`;
if (found.length === 0) {
  console.error(`Publisher not found: ${pubKey}`);
  process.exit(1);
}

const current = found[0];
const nextPlan = args.plan ? args.plan.trim().toLowerCase() : current.plan;
const nextStatus = args.status ? args.status.trim().toLowerCase() : current.status;
const nextLocalhost =
  args['allow-localhost'] !== undefined
    ? args['allow-localhost'] === 'true'
    : current.allow_localhost;

if (!['free', 'pro', 'business'].includes(nextPlan) || !['active', 'suspended'].includes(nextStatus)) {
  console.error('Invalid plan or status value');
  process.exit(1);
}

await sql`
  update publishers
  set plan = ${nextPlan}, status = ${nextStatus}, allow_localhost = ${nextLocalhost}
  where id = ${current.id}
`;

if (args.domains !== undefined) {
  const domains = args.domains
    .split(',')
    .map((d) => normalizeDomain(d))
    .filter(Boolean);
  await sql`delete from publisher_domains where publisher_id = ${current.id}`;
  for (const domain of domains) {
    await sql`
      insert into publisher_domains (publisher_id, domain)
      values (${current.id}, ${domain})
      on conflict do nothing
    `;
  }
}

console.log(JSON.stringify({ pub_key: pubKey, plan: nextPlan, status: nextStatus, allow_localhost: nextLocalhost }, null, 2));
