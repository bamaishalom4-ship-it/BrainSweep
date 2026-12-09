/**
 * Reversible, idempotent CSV importer for legacy Google Apps Script leaderboard scores.
 *
 * Modes:
 *   --dry-run   (default) Parse, clean, estimate, and print summary counts only (no DB writes)
 *   --commit    Write players + legacy rounds inside a single atomic transaction (idempotent)
 *   --rollback  Delete ONLY rounds where source = 'legacy_import'
 *
 * Optional:
 *   --file <path>  Path to CSV file (default: data/legacy-scores.csv)
 *
 * Security & Scope:
 *   - Reads DATABASE_URL from env / .env.local only (never prints secrets)
 *   - Imported rows have publisher_id = null, is_daily = false, daily_key = null,
 *     status = 'imported', source = 'legacy_import' so they appear ONLY on the
 *     all-time global board by difficulty and never feed analytics, rewards, or Daily Sweep.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { getSql } from '../api/_db.js';
import {
  SCORE_VALIDATION_CONFIG,
  isValidDifficulty,
  validateUsername,
  loadUsernameBlocklist,
} from '../api/_rounds.js';
import { computeHeadlineScore } from '../src/score.js';
import { loadLocalEnv } from './_env.mjs';

export const LEGACY_SOURCE = 'legacy_import';
export const DEFAULT_CSV_PATH = path.join('data', 'legacy-scores.csv');
export const MIN_LEGACY_TIME_SEC = 3;
export const MAX_LEGACY_TIME_SEC = 60;

const KNOWN_COLUMN_ALIASES = new Set([
  'name',
  'username',
  'player',
  'difficulty',
  'diff',
  'found',
  'score',
  'best_score',
  'time',
  'time_sec',
  'seconds',
  'time_ms',
  'date',
  'day',
  'created_at',
  'timestamp',
  'email',
  'player_id',
]);

/**
 * RFC-4180 compliant CSV parser handling quoted commas, escaped quotes, and CRLF/LF.
 */
export function parseCsvText(rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') {
        i += 1;
      }
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) {
    rows.push(row);
  }

  if (rows.length === 0) {
    return { headers: [], records: [], unknownColumns: [] };
  }

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const unknownColumns = headers.filter((h) => h && !KNOWN_COLUMN_ALIASES.has(h));
  const records = [];

  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      if (headers[c]) {
        obj[headers[c]] = (cells[c] ?? '').trim();
      }
    }
    records.push(obj);
  }

  return { headers, records, unknownColumns };
}

/**
 * Maximum headline points a real validated round can produce on a given difficulty.
 * Uses the minimum plausible time (>= 3s and >= targetCount * MIN_MS_PER_TARGET).
 */
export function getMaxRealRoundPoints(difficulty) {
  const diff = String(difficulty || '').toLowerCase();
  const targetCount = SCORE_VALIDATION_CONFIG.DIFFICULTY_TARGETS[diff];
  if (!targetCount) return 0;

  const minRealTimeMs = Math.max(
    MIN_LEGACY_TIME_SEC * 1000,
    targetCount * SCORE_VALIDATION_CONFIG.MIN_MS_PER_TARGET
  );
  return computeHeadlineScore({
    found: targetCount,
    targetCount,
    timeTakenMs: minRealTimeMs,
    maxStreak: targetCount,
    mistakes: 0,
    totalDurationMs: SCORE_VALIDATION_CONFIG.ROUND_DURATION_MS,
  });
}

/**
 * ESTIMATE ONLY: Legacy Apps Script rows do not record streak or mistake counts.
 * Estimates headline points using the shared src/score.js formula with:
 *   - found = recorded found count
 *   - mistakes = 0
 *   - maxStreak = found
 *   - remaining time = 60 - recorded timeSec
 *   - clean sweep bonus only when found === targetCount for that difficulty
 * Capped strictly at the maximum points a real validated round can produce on that difficulty.
 */
export function estimateLegacyPoints({ difficulty, found, timeSec }) {
  const diff = String(difficulty || '').toLowerCase();
  const targetCount = SCORE_VALIDATION_CONFIG.DIFFICULTY_TARGETS[diff];
  if (!targetCount) return 0;

  const timeTakenMs = Math.round(Number(timeSec) * 1000);
  const estimated = computeHeadlineScore({
    found,
    targetCount,
    timeTakenMs,
    maxStreak: found,
    mistakes: 0,
    totalDurationMs: SCORE_VALIDATION_CONFIG.ROUND_DURATION_MS,
  });

  const cap = getMaxRealRoundPoints(diff);
  return Math.min(cap, estimated);
}

function normalizeDayKey(rawDate) {
  const s = String(rawDate || '').trim();
  if (!s) return 'unknown';
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const parsed = new Date(s);
  if (Number.isFinite(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return 'unknown';
}

function toTimestampIso(rawDate) {
  const s = String(rawDate || '').trim();
  if (!s) return new Date('2026-11-22T12:00:00.000Z').toISOString();
  const isoDateOnly = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateOnly) {
    return `${isoDateOnly[1]}-${isoDateOnly[2]}-${isoDateOnly[3]}T12:00:00.000Z`;
  }
  const parsed = new Date(s);
  if (Number.isFinite(parsed.getTime())) {
    return parsed.toISOString();
  }
  return new Date('2026-11-22T12:00:00.000Z').toISOString();
}

function pickField(rec, keys) {
  for (const k of keys) {
    if (rec[k] !== undefined && rec[k] !== '') return rec[k];
  }
  return '';
}

function stableHash(input) {
  return crypto.createHash('sha256').update(String(input)).digest('hex').slice(0, 24);
}

/**
 * Parses, cleans, estimates, and deduplicates legacy CSV rows.
 * Pure & side-effect free (used by --dry-run, --commit, and unit tests).
 */
export function prepareLegacyImport(csvText, { blocklist = loadUsernameBlocklist() } = {}) {
  const { records, unknownColumns } = parseCsvText(csvText);
  const rejectedByReason = {};
  const reject = (reason) => {
    rejectedByReason[reason] = (rejectedByReason[reason] || 0) + 1;
  };

  const exactSeen = new Set();
  const bestByNameDiffDay = new Map();

  for (const rec of records) {
    const rawName = pickField(rec, ['name', 'username', 'player']).trim();
    if (!rawName) {
      reject('invalid_name');
      continue;
    }
    const nameCheck = validateUsername(rawName, blocklist);
    if (!nameCheck.ok) {
      reject('invalid_or_blocked_name');
      continue;
    }

    const difficulty = pickField(rec, ['difficulty', 'diff']).trim().toLowerCase();
    if (!isValidDifficulty(difficulty)) {
      reject('invalid_difficulty');
      continue;
    }

    const targetCount = SCORE_VALIDATION_CONFIG.DIFFICULTY_TARGETS[difficulty];
    const foundRaw = pickField(rec, ['found', 'score', 'best_score']).trim();
    if (!/^-?\d+$/.test(foundRaw)) {
      reject('impossible_found');
      continue;
    }
    const found = Number.parseInt(foundRaw, 10);
    if (!Number.isInteger(found) || found <= 0 || found > targetCount) {
      reject('impossible_found');
      continue;
    }

    const timeSecRaw = pickField(rec, ['time', 'time_sec', 'seconds']).trim();
    const timeMsRaw = pickField(rec, ['time_ms']).trim();
    let timeSec = NaN;
    if (timeSecRaw !== '') {
      timeSec = Number(timeSecRaw.replace(/s$/i, ''));
    } else if (timeMsRaw !== '') {
      timeSec = Number(timeMsRaw) / 1000;
    }

    if (
      !Number.isFinite(timeSec) ||
      timeSec < MIN_LEGACY_TIME_SEC ||
      timeSec > MAX_LEGACY_TIME_SEC
    ) {
      reject('impossible_time');
      continue;
    }

    const timeMs = Math.round(timeSec * 1000);
    const nameLower = nameCheck.username.toLowerCase();
    const exactKey = `${nameLower}|${difficulty}|${found}|${timeMs}`;
    if (exactSeen.has(exactKey)) {
      reject('duplicate_exact');
      continue;
    }
    exactSeen.add(exactKey);

    const rawDate = pickField(rec, ['date', 'day', 'created_at', 'timestamp']);
    const dayKey = normalizeDayKey(rawDate);
    const recordedAtIso = toTimestampIso(rawDate);

    // ESTIMATE: computed from found + timeSec with mistakes=0, maxStreak=found, capped at real-round max
    const estimatedPoints = estimateLegacyPoints({ difficulty, found, timeSec });
    const playerId = `legacy_${stableHash(`legacy_player:${nameLower}`)}`;
    const roundId = `legacy_${stableHash(
      `legacy_round:${nameLower}:${difficulty}:${dayKey}:${found}:${timeMs}`
    )}`;

    const candidate = {
      roundId,
      playerId,
      username: nameCheck.username,
      difficulty,
      found,
      points: estimatedPoints, // ESTIMATE (see estimateLegacyPoints)
      maxStreak: found, // ESTIMATE
      mistakes: 0, // ESTIMATE
      timeMs,
      dayKey,
      recordedAtIso,
      // Explicitly isolated from publisher analytics, rewards, and daily-sweep boards
      publisherId: null,
      isDaily: false,
      dailyKey: null,
      status: 'imported',
      source: LEGACY_SOURCE,
    };

    const dayBucketKey = `${nameLower}|${difficulty}|${dayKey}`;
    const existing = bestByNameDiffDay.get(dayBucketKey);
    if (existing) {
      reject('duplicate_name_difficulty_day');
      const isBetter =
        candidate.points > existing.points ||
        (candidate.points === existing.points && candidate.timeMs < existing.timeMs);
      if (isBetter) {
        bestByNameDiffDay.set(dayBucketKey, candidate);
      }
    } else {
      bestByNameDiffDay.set(dayBucketKey, candidate);
    }
  }

  const acceptedRows = Array.from(bestByNameDiffDay.values());
  const rowsRejected = Object.values(rejectedByReason).reduce((acc, n) => acc + n, 0);

  return {
    rowsRead: records.length,
    rowsAccepted: acceptedRows.length,
    rowsRejected,
    unknownColumns,
    rejectedByReason,
    acceptedRows,
  };
}

/**
 * Commits accepted rows in a single atomic transaction (idempotent via stable round_id).
 */
export async function commitLegacyImport(sql, acceptedRows) {
  if (!Array.isArray(acceptedRows) || acceptedRows.length === 0) {
    return { playersInserted: 0, roundsInserted: 0 };
  }

  // Deduplicate players for insertion
  const playersById = new Map();
  for (const r of acceptedRows) {
    if (!playersById.has(r.playerId)) {
      playersById.set(r.playerId, { playerId: r.playerId, username: r.username });
    }
  }
  const uniquePlayers = Array.from(playersById.values());

  const runBatch = (txn) => {
    const queries = [];
    for (const p of uniquePlayers) {
      queries.push(
        txn`
          insert into players (player_id, username, email_hash, marketing_opt_in)
          values (${p.playerId}, ${p.username}, null, false)
          on conflict (player_id) do nothing
          returning player_id
        `
      );
    }
    for (const r of acceptedRows) {
      queries.push(
        txn`
          insert into rounds (
            round_id, player_id, publisher_id, difficulty,
            is_daily, daily_key, started_at, finished_at,
            score, points, found_count, max_streak, mistakes,
            time_ms, status, source
          )
          values (
            ${r.roundId}, ${r.playerId}, null, ${r.difficulty},
            false, null, ${r.recordedAtIso}::timestamptz, ${r.recordedAtIso}::timestamptz,
            ${r.found}, ${r.points}, ${r.found}, ${r.maxStreak}, ${r.mistakes},
            ${r.timeMs}, 'imported', ${LEGACY_SOURCE}
          )
          on conflict (round_id) do nothing
          returning round_id
        `
      );
    }
    return queries;
  };

  let results;
  if (typeof sql.transaction === 'function') {
    results = await sql.transaction((txn) => runBatch(txn));
  } else {
    // Generic SQL client fallback inside explicit transaction
    await sql`begin`;
    try {
      results = [];
      for (const q of runBatch(sql)) {
        results.push(await q);
      }
      await sql`commit`;
    } catch (err) {
      await sql`rollback`;
      throw err;
    }
  }

  const playerResults = results.slice(0, uniquePlayers.length);
  const roundResults = results.slice(uniquePlayers.length);

  const playersInserted = playerResults.filter((res) => Array.isArray(res) && res.length > 0).length;
  const roundsInserted = roundResults.filter((res) => Array.isArray(res) && res.length > 0).length;

  return { playersInserted, roundsInserted };
}

/**
 * Reverses a legacy import by deleting ONLY rounds tagged with source = 'legacy_import'.
 */
export async function rollbackLegacyImport(sql) {
  const deleted = await sql`
    delete from rounds
    where source = ${LEGACY_SOURCE}
    returning round_id
  `;
  return { roundsDeleted: Array.isArray(deleted) ? deleted.length : 0 };
}

async function main() {
  loadLocalEnv();

  const args = process.argv.slice(2);
  const isCommit = args.includes('--commit');
  const isRollback = args.includes('--rollback');
  const fileIdx = args.indexOf('--file');
  const csvPath = fileIdx !== -1 && args[fileIdx + 1] ? args[fileIdx + 1] : DEFAULT_CSV_PATH;

  if (isCommit && isRollback) {
    console.error('Error: pass either --commit or --rollback, not both.');
    process.exit(1);
  }

  if (isRollback) {
    const sql = getSql();
    const res = await rollbackLegacyImport(sql);
    console.log(JSON.stringify({ mode: 'rollback', ...res }, null, 2));
    return;
  }

  if (!fs.existsSync(csvPath)) {
    console.error(
      `CSV file not found at "${csvPath}". Place your export at ${DEFAULT_CSV_PATH} or pass --file <path>.`
    );
    process.exit(1);
  }

  const raw = fs.readFileSync(csvPath, 'utf8');
  const prepared = prepareLegacyImport(raw);

  const summary = {
    mode: isCommit ? 'commit' : 'dry-run',
    file: csvPath,
    unknownColumns: prepared.unknownColumns,
    rowsRead: prepared.rowsRead,
    rowsAccepted: prepared.rowsAccepted,
    rowsRejected: prepared.rowsRejected,
    rejectedByReason: prepared.rejectedByReason,
  };

  if (!isCommit) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  const sql = getSql();
  const committed = await commitLegacyImport(sql, prepared.acceptedRows);
  console.log(JSON.stringify({ ...summary, ...committed }, null, 2));
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main().catch((err) => {
    console.error(`Import failed: ${err?.code || err?.message || 'Error'}`);
    process.exit(1);
  });
}
