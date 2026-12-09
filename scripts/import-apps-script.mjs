import fs from 'node:fs';
import crypto from 'node:crypto';
import { getSql } from '../api/_db.js';
import { hashIdentifier, isValidDifficulty } from '../api/_rounds.js';
import { loadLocalEnv } from './_env.mjs';

loadLocalEnv();

const fileIdx = process.argv.indexOf('--file');
const csvPath = fileIdx !== -1 ? process.argv[fileIdx + 1] : '';
if (!csvPath || !fs.existsSync(csvPath)) {
  console.error('Usage: node scripts/import-apps-script.mjs --file path/to/apps-script-export.csv');
  process.exit(1);
}

const raw = fs.readFileSync(csvPath, 'utf8').trim();
const lines = raw.split(/\r?\n/);
if (lines.length < 2) {
  console.log('No rows to import.');
  process.exit(0);
}

const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
const col = (row, name) => {
  const i = headers.indexOf(name);
  return i === -1 ? '' : (row[i] || '').trim().replace(/^"|"$/g, '');
};

const sql = getSql();
let playersImported = 0;
let roundsImported = 0;

for (let i = 1; i < lines.length; i++) {
  const cols = lines[i].split(',');
  const username = col(cols, 'username');
  if (!username) continue;

  const email = col(cols, 'email').toLowerCase();
  const playerId = col(cols, 'player_id') || `import_${hashIdentifier(email || username, 'import').slice(0, 24)}`;
  const emailHash = email ? hashIdentifier(email, process.env.ROUND_SIGNING_SECRET || 'email') : null;

  await sql`
    insert into players (player_id, username, email_hash, marketing_opt_in)
    values (${playerId}, ${username.slice(0, 20)}, ${emailHash}, false)
    on conflict (player_id) do nothing
  `;
  playersImported++;

  const diff = (col(cols, 'difficulty') || 'easy').toLowerCase();
  const score = parseInt(col(cols, 'score') || col(cols, 'best_score') || '0', 10);
  const timeMs = parseInt(col(cols, 'time_ms') || '60000', 10);
  if (isValidDifficulty(diff) && score > 0) {
    const roundId = `import_${crypto.createHash('sha256').update(`${playerId}:${diff}:${score}:${i}`).digest('hex').slice(0, 24)}`;
    await sql`
      insert into rounds (round_id, player_id, difficulty, is_daily, score, time_ms, started_at, finished_at, status)
      values (${roundId}, ${playerId}, ${diff}, false, ${score}, ${timeMs}, now(), now(), 'imported')
      on conflict (round_id) do nothing
    `;
    roundsImported++;
  }
}

console.log(JSON.stringify({ playersImported, roundsImported }, null, 2));
