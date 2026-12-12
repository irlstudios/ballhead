'use strict';

// SQL for the GBCL results webhook. Takes a connected pg client and runs no
// BEGIN/COMMIT of its own: the caller owns the transaction (index.js commits,
// test/gbcl_webhook_store.test.js rolls back).

// Feed games replace the owner running /league-submit-game, so they are written
// to league_games the same way and every existing surface (/league-games, the
// staff overview, tier sync) counts them. Must match OWNER_REPORTED_STATUS in
// utils/league_games.js.
const OWNER_REPORTED_STATUS = 'Owner Reported';
// Stands in for the Discord id of the owner who would have submitted the game.
const FEED_SUBMITTED_BY = 'feed:gbcl';

// Applies one event if it is newer than what is stored for that game. The
// sequence guard makes retries, replays and out-of-order deliveries no-ops,
// and the row lock taken by the upsert serializes concurrent deliveries.
// playerIds are the Discord ids from the box score; they feed the same
// unique-players metrics as the players tagged in /league-submit-game.
async function applyGameEvent(client, { leagueId, gameId, sequence, status, eventId, payload, playerIds = [] }) {
    const upsert = await client.query(
        `INSERT INTO league_feed_games AS f (league_id, source_game_id, sequence, status, last_event_id, payload)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (league_id, source_game_id) DO UPDATE
             SET sequence = EXCLUDED.sequence,
                 status = EXCLUDED.status,
                 last_event_id = EXCLUDED.last_event_id,
                 payload = EXCLUDED.payload,
                 updated_at = NOW()
             WHERE f.sequence < EXCLUDED.sequence
         RETURNING id, league_game_id`,
        [leagueId, gameId, sequence, status, eventId, JSON.stringify(payload)]
    );
    if (upsert.rowCount === 0) {
        return { applied: false };
    }
    const { id, league_game_id: linkedGameId } = upsert.rows[0];

    if (status === 'final') {
        const countedGameId = linkedGameId ?? await insertCountedGame(client, id, leagueId, tipoffAt(payload));
        // A correction can change who played, so the list is replaced, not merged.
        await client.query('DELETE FROM league_game_players WHERE game_id = $1', [countedGameId]);
        if (playerIds.length > 0) {
            await client.query(
                'INSERT INTO league_game_players (game_id, discord_id) SELECT $1, unnest($2::text[])',
                [countedGameId, playerIds]
            );
        }
    }
    if (status === 'withdrawn' && linkedGameId !== null) {
        await client.query('DELETE FROM league_game_players WHERE game_id = $1', [linkedGameId]);
        await client.query(
            `WITH uncounted AS (
                 DELETE FROM league_games WHERE id = $2 AND submitted_by = $3
             )
             UPDATE league_feed_games SET league_game_id = NULL WHERE id = $1`,
            [id, linkedGameId, FEED_SUBMITTED_BY]
        );
    }
    return { applied: true };
}

// The game's tipoff as an ISO string, or null when missing or unparseable.
// A counted game is dated by it so backfilled games land in the weeks they
// were played; null falls back to the time we received the game.
function tipoffAt(payload) {
    const value = payload?.game?.tipoff_at;
    return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
}

async function insertCountedGame(client, feedGameId, leagueId, playedAt) {
    const linked = await client.query(
        `WITH counted AS (
             INSERT INTO league_games (league_id, sport, verification_status, submitted_by, created_at)
             VALUES ($2, (SELECT sport FROM "Active Leagues" WHERE league_id = $2), $3, $4, COALESCE($5::timestamptz, NOW()))
             RETURNING id
         )
         UPDATE league_feed_games SET league_game_id = (SELECT id FROM counted) WHERE id = $1
         RETURNING league_game_id`,
        [feedGameId, leagueId, OWNER_REPORTED_STATUS, FEED_SUBMITTED_BY, playedAt]
    );
    return linked.rows[0].league_game_id;
}

module.exports = { applyGameEvent, FEED_SUBMITTED_BY };
