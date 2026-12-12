# GBCL results webhook

GBCL's stats site (gbcl.net) sends us each game the moment it goes Final, so the
league owner does not have to run `/league-submit-game`. This Lambda receives
those calls and stores them in the Ballhead database for league 451.

**URL to give GBCL:** https://r432t66bq57fs4m4oih7z7gmbi0fnbzq.lambda-url.us-east-2.on.aws/

## What it does

| Event | Result |
|-------|--------|
| `ping` | 200, nothing stored |
| `game.final` | Game stored; one `league_games` row added so it counts in `/league-games`, the staff overview and tier sync. Players with a Discord id are added to `league_game_players` |
| `game.updated` | Stored data and player list replaced with the corrected version |
| `game.withdrawn` | Game marked withdrawn; its `league_games` row and players removed |
| anything else | 200 and ignored |

- Every request must carry `X-GBCL-Timestamp` and `X-GBCL-Signature: v1=<HMAC-SHA256(secret, timestamp + "." + raw_body)>`, hex or base64. A bad or missing signature gets 401.
- An event only applies if its `sequence` is higher than the one stored for that game. Retries, duplicates and late deliveries return 200 with `"applied": false`.
- A database failure returns 500, so GBCL retries (30s, 2m, 1h, 6h).
- With no secret set, everything gets 503.

## Where the data lives

`league_feed_games` (see `schema.sql`), one row per GBCL game. `payload` holds
the full event body as sent. Its shape is in `test/fixtures/gbcl_game_final.json`,
the sample GBCL sent on 2026-12-09.

Results:

```sql
SELECT source_game_id,
       (payload->'game'->>'tipoff_at')::timestamptz AS tipoff,
       payload->'game'->'away_team'->>'name' AS away,
       (payload->'game'->>'away_score')::int AS away_score,
       payload->'game'->'home_team'->>'name' AS home,
       (payload->'game'->>'home_score')::int AS home_score,
       (payload->'game'->>'forfeit')::boolean AS forfeit
FROM league_feed_games
WHERE league_id = 451 AND status = 'final'
ORDER BY tipoff DESC;
```

Box score lines:

```sql
SELECT f.source_game_id, b->'player'->>'name' AS player, (b->>'team_id')::int AS team_id,
       (b->>'points')::int AS pts, (b->>'rebounds')::int AS reb, (b->>'assists')::int AS ast
FROM league_feed_games f, jsonb_array_elements(f.payload->'box_score') AS b
WHERE f.league_id = 451 AND f.status = 'final';
```

Games written to `league_games` by this feed have `submitted_by = 'feed:gbcl'` and `created_at` set to the game's `tipoff_at` (time received if it is missing), so backfilled games count in the weeks they were played.

Players: a box score row counts toward unique-player stats only when
`player.discord_id` is set, which is when that player linked Discord on GBCL's
site. Unlike `/league-submit-game`, the ids are not checked against the server's
member list; the signature is what vouches for them.

## Day to day

- **Set or rotate the signing secret:** `./set-secret.sh`
- **Ship a code change:** `./deploy.sh`
- **Logs:** CloudWatch log group `/aws/lambda/gbcl-webhook` (us-east-2). One line per event.
- **Tests:** `node --test test/gbcl_webhook.test.js` from the repo root. The SQL
  test needs a database and rolls back everything it does:
  `GBCL_ITEST=1 node --test test/gbcl_webhook_store.test.js` with the `DB_*` variables set.

## AWS and database resources (created once, 2026-12-09)

All in us-east-2, the same account and VPC as the `ballhead-database` RDS instance.

| Resource | Name | Notes |
|----------|------|-------|
| Lambda | `gbcl-webhook` | Node 22, 7s timeout, reserved concurrency 5, Function URL with auth NONE |
| IAM role | `gbcl-webhook-lambda` | `AWSLambdaVPCAccessExecutionRole` only |
| Security group | `gbcl-webhook-lambda` (sg-07185672f5dd0bdb2) | Outbound to the database on 5432 only |
| Rule on the database's security group | sg-09d03d6126fa3141e | Inbound 5432 from the group above |
| Postgres role | `gbcl_webhook` | Can read and write `league_feed_games`, insert and delete `league_games` and `league_game_players`, read `league_id` and `sport` of "Active Leagues". Nothing else |
| Postgres table | `league_feed_games` | |

Lambda environment variables: `DB_HOST`, `DB_DATABASE_NAME`, `DB_USER`,
`DB_PASSWORD`, `LEAGUE_ID` (451), `GBCL_SIGNING_SECRET`.

To remove it all: delete the Lambda, the IAM role, the inbound rule, then the
security group; `DROP TABLE league_feed_games; DROP OWNED BY gbcl_webhook; DROP ROLE gbcl_webhook;`.
