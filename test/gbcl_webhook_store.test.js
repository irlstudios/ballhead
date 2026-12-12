'use strict';

// Integration test for the webhook's SQL. It needs a real Postgres, so it only
// runs when asked for:
//
//   GBCL_ITEST=1 node --test test/gbcl_webhook_store.test.js
//
// with DB_HOST / DB_USER / DB_PASSWORD / DB_DATABASE_NAME set. Everything runs
// in one transaction that is rolled back, under a league id no real league
// uses, so nothing is left behind.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { applyGameEvent, FEED_SUBMITTED_BY } = require('../lambdas/gbcl_webhook/store');

const LEAGUE_ID = -451;
const SCHEMA = fs.readFileSync(path.join(__dirname, '../lambdas/gbcl_webhook/schema.sql'), 'utf8');

test('feed events apply in sequence order and keep league_games in step', { skip: !process.env.GBCL_ITEST }, async () => {
    const { Client } = require('pg');
    const client = new Client({
        host: process.env.DB_HOST,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_DATABASE_NAME,
        ssl: { rejectUnauthorized: false },
    });
    await client.connect();

    const [P1, P2, P3] = ['900000000000000001', '900000000000000002', '900000000000000003'];
    const send = (gameId, sequence, status, marker, playerIds = []) => applyGameEvent(client, {
        leagueId: LEAGUE_ID,
        gameId,
        sequence,
        status,
        eventId: `evt_${sequence}`,
        payload: { marker },
        playerIds,
    });
    const playersOf = async (leagueGameId) => (await client.query(
        'SELECT discord_id FROM league_game_players WHERE game_id = $1 ORDER BY discord_id',
        [leagueGameId]
    )).rows.map((r) => r.discord_id);
    const feedRow = async (gameId) => (await client.query(
        'SELECT sequence::int AS sequence, status, league_game_id, payload FROM league_feed_games WHERE league_id = $1 AND source_game_id = $2',
        [LEAGUE_ID, gameId]
    )).rows[0];
    const countedGames = async () => (await client.query(
        'SELECT id, verification_status, submitted_by FROM league_games WHERE league_id = $1',
        [LEAGUE_ID]
    )).rows;

    try {
        await client.query('BEGIN');
        // Skipped where the table exists, so the webhook's own role (no CREATE) can run this.
        const { rows: [{ exists }] } = await client.query("SELECT to_regclass('league_feed_games') IS NOT NULL AS exists");
        if (!exists) {
            await client.query(SCHEMA);
        }

        // First final: stored, and one league_games row makes it count.
        assert.deepStrictEqual(await send('g1', 10, 'final', 'first', [P1, P2]), { applied: true });
        let games = await countedGames();
        assert.strictEqual(games.length, 1);
        assert.strictEqual(games[0].verification_status, 'Owner Reported');
        assert.strictEqual(games[0].submitted_by, FEED_SUBMITTED_BY);
        assert.strictEqual((await feedRow('g1')).league_game_id, games[0].id);
        const firstCountedId = games[0].id;
        assert.deepStrictEqual(await playersOf(firstCountedId), [P1, P2]);

        // Retry of the same event: ignored, no second counted game.
        assert.deepStrictEqual(await send('g1', 10, 'final', 'retry', [P3]), { applied: false });
        assert.strictEqual((await countedGames()).length, 1);
        assert.strictEqual((await feedRow('g1')).payload.marker, 'first');
        assert.deepStrictEqual(await playersOf(firstCountedId), [P1, P2]);

        // Correction: payload and players replaced, still one counted game.
        assert.deepStrictEqual(await send('g1', 12, 'final', 'corrected', [P2, P3]), { applied: true });
        assert.deepStrictEqual(await playersOf(firstCountedId), [P2, P3]);
        assert.strictEqual((await countedGames()).length, 1);
        assert.strictEqual((await feedRow('g1')).payload.marker, 'corrected');

        // An older correction arriving late must not overwrite the newer one.
        assert.deepStrictEqual(await send('g1', 11, 'final', 'late'), { applied: false });
        assert.strictEqual((await feedRow('g1')).payload.marker, 'corrected');

        // Withdrawn: the game stops counting but the record stays.
        assert.deepStrictEqual(await send('g1', 13, 'withdrawn', 'gone'), { applied: true });
        assert.strictEqual((await countedGames()).length, 0);
        assert.deepStrictEqual(await playersOf(firstCountedId), []);
        let row = await feedRow('g1');
        assert.strictEqual(row.status, 'withdrawn');
        assert.strictEqual(row.league_game_id, null);

        // A final from before the withdrawal cannot bring it back.
        assert.deepStrictEqual(await send('g1', 12, 'final', 'replay'), { applied: false });
        assert.strictEqual((await countedGames()).length, 0);

        // The game is replayed and goes final again: it counts again.
        assert.deepStrictEqual(await send('g1', 14, 'final', 'replayed', [P1]), { applied: true });
        games = await countedGames();
        assert.strictEqual(games.length, 1);
        assert.deepStrictEqual(await playersOf(games[0].id), [P1]);
        assert.strictEqual((await feedRow('g1')).league_game_id, games[0].id);

        // Withdrawal for a game we never saw: remembered, so its late final is ignored.
        assert.deepStrictEqual(await send('g2', 20, 'withdrawn', 'unseen'), { applied: true });
        assert.deepStrictEqual(await send('g2', 19, 'final', 'late final'), { applied: false });
        row = await feedRow('g2');
        assert.strictEqual(row.status, 'withdrawn');
        assert.strictEqual(row.league_game_id, null);
        assert.strictEqual((await countedGames()).length, 1);

        // A counted game is dated by its tipoff, so a backfill lands in the
        // weeks the games were played, not the week they were sent.
        const createdAtOf = async (gameId) => (await client.query(
            'SELECT g.created_at FROM league_games g JOIN league_feed_games f ON f.league_game_id = g.id WHERE f.league_id = $1 AND f.source_game_id = $2',
            [LEAGUE_ID, gameId]
        )).rows[0].created_at;
        const sendFinal = (gameId, tipoffAt) => applyGameEvent(client, {
            leagueId: LEAGUE_ID, gameId, sequence: 1, status: 'final', eventId: `evt_${gameId}`,
            payload: { game: { tipoff_at: tipoffAt } },
        });
        await sendFinal('g3', '2026-10-01T01:00:00Z');
        assert.strictEqual((await createdAtOf('g3')).toISOString(), '2026-10-01T01:00:00.000Z');
        // Missing or unparseable tipoff: falls back to the time we received it.
        const { rows: [{ now }] } = await client.query('SELECT NOW() AS now');
        for (const [gameId, tipoffAt] of [['g4', undefined], ['g5', 'not a date'], ['g6', 12345]]) {
            await sendFinal(gameId, tipoffAt);
            assert.strictEqual((await createdAtOf(gameId)).getTime(), now.getTime());
        }
    } finally {
        await client.query('ROLLBACK').catch(() => {});
        await client.end();
    }
});
