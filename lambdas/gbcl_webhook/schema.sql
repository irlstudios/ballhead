-- Games pushed to us by a league's own stats site (GBCL results webhook).
-- One row per league game, holding the latest event the sender delivered.
-- Run once against the Ballhead database; safe to re-run.
CREATE TABLE IF NOT EXISTS league_feed_games (
    id SERIAL PRIMARY KEY,
    league_id INTEGER NOT NULL,
    source_game_id TEXT NOT NULL,
    -- Sender's event sequence; an event only applies if it is newer than this.
    sequence BIGINT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('final', 'withdrawn')),
    last_event_id TEXT,
    -- The league_games row that makes this game count in Ballhead's stats.
    -- NULL while withdrawn.
    league_game_id INTEGER,
    -- The full event body as sent (event fields, game, box_score).
    payload JSONB NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (league_id, source_game_id)
);
