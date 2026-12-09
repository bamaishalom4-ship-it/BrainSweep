import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  LEGACY_SOURCE,
  parseCsvText,
  getMaxRealRoundPoints,
  estimateLegacyPoints,
  prepareLegacyImport,
  commitLegacyImport,
  rollbackLegacyImport,
} from '../../scripts/import-apps-script.mjs';

const FIXTURE_PATH = path.resolve(process.cwd(), 'tests/fixtures/legacy-scores-sample.csv');

function createInMemorySql() {
  const players = new Map();
  const rounds = new Map();
  const analyticsWrites = [];

  const execQuery = async (strings, ...values) => {
    const q = strings.join(' ').replace(/\s+/g, ' ').trim().toLowerCase();

    if (q.startsWith('insert into events') || q.startsWith('insert into reward_grants')) {
      analyticsWrites.push(q);
      return [];
    }
    if (q.startsWith('insert into players')) {
      const [playerId, username] = values;
      if (players.has(playerId)) return [];
      players.set(playerId, { player_id: playerId, username });
      return [{ player_id: playerId }];
    }
    if (q.startsWith('insert into rounds')) {
      const [
        roundId,
        playerId,
        difficulty,
        startedAt,
        finishedAt,
        score,
        points,
        foundCount,
        maxStreak,
        mistakes,
        timeMs,
        source,
      ] = values;
      if (rounds.has(roundId)) return [];
      rounds.set(roundId, {
        round_id: roundId,
        player_id: playerId,
        publisher_id: null,
        difficulty,
        is_daily: false,
        daily_key: null,
        started_at: startedAt,
        finished_at: finishedAt,
        score,
        points,
        found_count: foundCount,
        max_streak: maxStreak,
        mistakes,
        time_ms: timeMs,
        status: 'imported',
        source,
      });
      return [{ round_id: roundId }];
    }
    if (q.startsWith('delete from rounds where source =')) {
      const targetSource = values[0];
      const deleted = [];
      for (const [id, row] of rounds.entries()) {
        if (row.source === targetSource) {
          rounds.delete(id);
          deleted.push({ round_id: id });
        }
      }
      return deleted;
    }
    return [];
  };

  let transactionCalls = 0;
  execQuery.transaction = async (fn) => {
    transactionCalls += 1;
    const queries = fn(execQuery);
    return Promise.all(queries);
  };

  return {
    sql: execQuery,
    players,
    rounds,
    analyticsWrites,
    getTransactionCalls: () => transactionCalls,
  };
}

describe('Legacy Apps Script CSV importer (parsing, cleaning, caps, idempotency, rollback)', () => {
  it('parses quoted CSV fields and reports unknown columns without failing', () => {
    const csv = fs.readFileSync(FIXTURE_PATH, 'utf8');
    const parsed = parseCsvText(csv);
    expect(parsed.unknownColumns).toEqual(['legacy_note']);
    expect(parsed.records.length).toBe(11);
    expect(parsed.records[0].name).toBe('kubo');
  });

  it('cleans names, rejects profanity and impossible bounds, and deduplicates exact + same-day rows', () => {
    const csv = fs.readFileSync(FIXTURE_PATH, 'utf8');
    const result = prepareLegacyImport(csv, { blocklist: ['fuck'] });

    expect(result.rowsRead).toBe(11);
    expect(result.rowsAccepted).toBe(3);
    expect(result.rowsRejected).toBe(8);
    expect(result.unknownColumns).toEqual(['legacy_note']);
    expect(result.rejectedByReason).toEqual({
      duplicate_exact: 1,
      duplicate_name_difficulty_day: 1,
      invalid_or_blocked_name: 1,
      impossible_found: 1,
      impossible_time: 2,
      invalid_difficulty: 1,
      invalid_name: 1,
    });

    // Keeps the better of kubo's two same-day Easy runs (12 in 18.8s over 11 in 24.0s)
    const kubo = result.acceptedRows.find((r) => r.username === 'kubo');
    expect(kubo).toBeTruthy();
    expect(kubo.found).toBe(12);
    expect(kubo.timeMs).toBe(18800);
    expect(kubo.isDaily).toBe(false);
    expect(kubo.dailyKey).toBeNull();
    expect(kubo.publisherId).toBeNull();
    expect(kubo.source).toBe(LEGACY_SOURCE);
  });

  it('estimates points via src/score.js and caps every estimate at the max real-round score per difficulty', () => {
    const easyKubo = estimateLegacyPoints({ difficulty: 'easy', found: 12, timeSec: 18.8 });
    expect(easyKubo).toBeGreaterThan(1000);
    expect(easyKubo).toBeLessThanOrEqual(getMaxRealRoundPoints('easy'));

    // Partial completion (found < targetCount) does NOT get the 150-pt clean sweep bonus
    const fullMed = estimateLegacyPoints({ difficulty: 'medium', found: 20, timeSec: 30 });
    const nearMed = estimateLegacyPoints({ difficulty: 'medium', found: 19, timeSec: 30 });
    expect(fullMed - nearMed).toBeGreaterThan(150);

    // Even at extreme fast times (e.g. 0.5s if called directly), cap holds for all 3 difficulties
    for (const [diff, count] of [
      ['easy', 12],
      ['medium', 20],
      ['hard', 25],
    ]) {
      const est = estimateLegacyPoints({ difficulty: diff, found: count, timeSec: 0.5 });
      expect(est).toBe(getMaxRealRoundPoints(diff));
    }
  });

  it('commits inside a single transaction, is idempotent on re-run, and rollback deletes only legacy_import rows', async () => {
    const csv = fs.readFileSync(FIXTURE_PATH, 'utf8');
    const prepared = prepareLegacyImport(csv, { blocklist: ['fuck'] });
    const db = createInMemorySql();

    // Seed a real live player round that must NEVER be touched by rollback
    db.rounds.set('live_round_1', {
      round_id: 'live_round_1',
      player_id: 'live_player_1',
      difficulty: 'easy',
      score: 12,
      points: 1400,
      status: 'accepted',
      source: null,
    });

    // First commit writes 3 players and 3 rounds in 1 transaction
    const first = await commitLegacyImport(db.sql, prepared.acceptedRows);
    expect(db.getTransactionCalls()).toBe(1);
    expect(first).toEqual({ playersInserted: 3, roundsInserted: 3 });
    expect(db.rounds.size).toBe(4);
    expect(db.analyticsWrites).toHaveLength(0);

    // Second commit with identical (or reordered) rows inserts 0 new rows (idempotent)
    const reordered = [...prepared.acceptedRows].reverse();
    const second = await commitLegacyImport(db.sql, reordered);
    expect(second).toEqual({ playersInserted: 0, roundsInserted: 0 });
    expect(db.rounds.size).toBe(4);

    // Rollback deletes ONLY source = 'legacy_import', leaving live_round_1 intact
    const rolled = await rollbackLegacyImport(db.sql);
    expect(rolled).toEqual({ roundsDeleted: 3 });
    expect(db.rounds.size).toBe(1);
    expect(db.rounds.has('live_round_1')).toBe(true);
  });
});
