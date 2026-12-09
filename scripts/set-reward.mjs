import { getSql } from '../api/_db.js';
import { isValidPubKey } from '../api/_licensing.js';
import { validateRewardRuleInput } from '../api/_rewards.js';
import { loadLocalEnv } from './_env.mjs';

loadLocalEnv();

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) out[key] = 'true';
    else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const pubKey = (args.pub || '').trim();
const kind = (args.kind || '').trim();
const threshold = parseInt(args.threshold || '1', 10);
const difficulty = args.difficulty ? args.difficulty.trim().toLowerCase() : null;
const label = args.label || '';
let payload = {};
if (args.payload) {
  payload = JSON.parse(args.payload);
}
const showCodeInGame = args['show-code-in-game'] === 'true';

if (!isValidPubKey(pubKey)) {
  console.error(
    'Usage: node scripts/set-reward.mjs --pub pk_... --kind score_at_least|complete_daily|streak_days --threshold 10 --label "10% Off Coupon" --payload \'{"type":"coupon","code":"BRAIN10"}\' [--difficulty easy]'
  );
  process.exit(1);
}

const validated = validateRewardRuleInput({ kind, threshold, difficulty, label, payload });
if (!validated.ok) {
  console.error(`Invalid reward rule: ${validated.error}`);
  process.exit(1);
}

const sql = getSql();
const pubs = await sql`select id from publishers where pub_key = ${pubKey} limit 1`;
if (pubs.length === 0) {
  console.error(`Publisher not found: ${pubKey}`);
  process.exit(1);
}

const rows = await sql`
  insert into reward_rules (publisher_id, kind, threshold, difficulty, label, payload, show_code_in_game)
  values (${pubs[0].id}, ${kind}, ${validated.threshold}, ${validated.difficulty}, ${validated.cleanLabel}, ${JSON.stringify(validated.payload)}::jsonb, ${showCodeInGame})
  returning id, kind, threshold, label
`;

console.log(JSON.stringify(rows[0], null, 2));
