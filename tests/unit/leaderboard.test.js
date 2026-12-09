import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import handler, { createLeaderboardHandler } from '../../api/leaderboard.js';

function createMockRes() {
  const headers = {};
  const res = {
    statusCode: null,
    body: null,
    headers,
    setHeader(name, value) {
      headers[String(name).toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe('GET /api/leaderboard handler', () => {
  let prevDbUrl;
  let errorSpy;

  beforeEach(() => {
    prevDbUrl = process.env.DATABASE_URL;
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    errorSpy.mockRestore();
  });

  it('returns 200 with entries sorted descending and global Cache-Control when called with no parameters', async () => {
    const mockSql = vi.fn(async () => [
      { username: 'Bob', score: 10, time_ms: 41000 },
      { username: 'Ada', score: 12, time_ms: 35000 },
      { username: 'Chidi', score: 12, time_ms: 28000 },
    ]);
    const h = createLeaderboardHandler({ getSqlImpl: () => mockSql });
    const res = createMockRes();

    await h({ method: 'GET', query: {} }, res);

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=15, s-maxage=30');
    expect(res.body).toEqual({
      entries: [
        { position: 1, username: 'Chidi', score: 12, timeMs: 28000 },
        { position: 2, username: 'Ada', score: 12, timeMs: 35000 },
        { position: 3, username: 'Bob', score: 10, timeMs: 41000 },
      ],
    });
  });

  it('returns 200 with empty entries array when table has no rows', async () => {
    const mockSql = vi.fn(async () => []);
    const h = createLeaderboardHandler({ getSqlImpl: () => mockSql });
    const res = createMockRes();

    await h({ method: 'GET', query: {} }, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ entries: [] });
  });

  it('rejects invalid scope, difficulty, limit, pub, or unknown query keys with 400 JSON', async () => {
    const mockSql = vi.fn(async () => []);
    const h = createLeaderboardHandler({ getSqlImpl: () => mockSql });

    const invalidCases = [
      { query: { scope: 'weekly' }, expectedError: 'invalid_scope' },
      { query: { difficulty: 'insane' }, expectedError: 'invalid_difficulty' },
      { query: { limit: '0' }, expectedError: 'invalid_limit' },
      { query: { limit: '101' }, expectedError: 'invalid_limit' },
      { query: { limit: '12.5' }, expectedError: 'invalid_limit' },
      { query: { limit: 'abc' }, expectedError: 'invalid_limit' },
      { query: { scope: 'publisher' }, expectedError: 'invalid_pub_key' },
      { query: { scope: 'publisher', pub: 'not_a_key' }, expectedError: 'invalid_pub_key' },
      { query: { board: 'global' }, expectedError: 'invalid_parameters' },
    ];

    for (const c of invalidCases) {
      const res = createMockRes();
      await h({ method: 'GET', query: c.query }, res);
      expect(res.statusCode).toBe(400);
      expect(res.body).toEqual({ error: c.expectedError });
    }
    expect(mockSql).not.toHaveBeenCalled();
  });

  it('returns 503 JSON without crashing when DATABASE_URL is missing', async () => {
    delete process.env.DATABASE_URL;
    const res = createMockRes();

    await handler({ method: 'GET', query: {} }, res);

    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({ error: 'database_unavailable' });
  });

  it('returns 404 for an unknown publisher key and sets no-store for active business publisher', async () => {
    const validPub = 'pk_live_1234567890abcdef1234';

    const missingPubSql = vi.fn(async () => []);
    const hMissing = createLeaderboardHandler({ getSqlImpl: () => missingPubSql });
    const resMissing = createMockRes();
    await hMissing({ method: 'GET', query: { scope: 'publisher', pub: validPub } }, resMissing);
    expect(resMissing.statusCode).toBe(404);
    expect(resMissing.body).toEqual({ error: 'publisher_not_found' });

    const activePubSql = vi.fn(async (strings) => {
      const sqlText = strings.join(' ').toLowerCase();
      if (sqlText.includes('from publishers')) {
        return [{ id: 'pub-uuid-1', plan: 'business', status: 'active' }];
      }
      return [{ username: 'Ngozi', score: 11, time_ms: 42000 }];
    });
    const hActive = createLeaderboardHandler({ getSqlImpl: () => activePubSql });
    const resActive = createMockRes();
    await hActive({ method: 'GET', query: { scope: 'publisher', pub: validPub, limit: '10' } }, resActive);
    expect(resActive.statusCode).toBe(200);
    expect(resActive.headers['cache-control']).toBe('no-store');
    expect(resActive.body).toEqual({
      entries: [{ position: 1, username: 'Ngozi', score: 11, timeMs: 42000 }],
    });
  });

  it('supports daily scope with daily_key filtering and public cache headers', async () => {
    let capturedSql = '';
    const mockSql = vi.fn(async (strings) => {
      capturedSql = strings.join(' ').toLowerCase();
      return [{ username: 'Tunde', score: 12, time_ms: 33000 }];
    });
    const h = createLeaderboardHandler({ getSqlImpl: () => mockSql });
    const res = createMockRes();

    await h({ method: 'GET', query: { scope: 'daily', difficulty: 'easy', limit: '5' } }, res);

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=15, s-maxage=30');
    expect(capturedSql).toContain('r.is_daily = true');
    expect(capturedSql).toContain('r.daily_key =');
    expect(res.body).toEqual({
      entries: [{ position: 1, username: 'Tunde', score: 12, timeMs: 33000 }],
    });
  });
});
