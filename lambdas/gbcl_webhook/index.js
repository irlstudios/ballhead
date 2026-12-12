'use strict';

const { Client } = require('pg');
const { handleRequest } = require('./webhook');
const { applyGameEvent } = require('./store');

// AWS Lambda entry point (Function URL, payload format 2.0) for the GBCL
// results webhook. All rules live in webhook.js and store.js; this file only
// adapts the Lambda event and owns the database transaction.

const LEAGUE_ID = Number(process.env.LEAGUE_ID);
const DB_TIMEOUT_MS = 3000;

// ponytail: one connection per event instead of a pool. GBCL sends about 20
// events a week; switch to a module-level pool if volume ever makes the
// connect time matter.
async function storeGameEvent(event) {
    const client = new Client({
        host: process.env.DB_HOST,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_DATABASE_NAME,
        // Same TLS setting as the bot's own pool in db.js.
        ssl: { rejectUnauthorized: false },
        connectionTimeoutMillis: DB_TIMEOUT_MS,
        query_timeout: DB_TIMEOUT_MS,
    });
    await client.connect();
    try {
        await client.query('BEGIN');
        const result = await applyGameEvent(client, { ...event, leagueId: LEAGUE_ID });
        await client.query('COMMIT');
        return result;
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
    } finally {
        await client.end().catch(() => {});
    }
}

exports.handler = async (event) => {
    if (!Number.isInteger(LEAGUE_ID)) {
        console.error('[gbcl-webhook] LEAGUE_ID is not set');
        return { statusCode: 503, headers: { 'content-type': 'application/json' }, body: '{"ok":false,"error":"Endpoint is not configured yet."}' };
    }
    return handleRequest(
        {
            method: event.requestContext?.http?.method,
            headers: event.headers,
            // The signature covers the exact bytes GBCL sent.
            rawBody: Buffer.from(event.body || '', event.isBase64Encoded ? 'base64' : 'utf8'),
        },
        { secret: process.env.GBCL_SIGNING_SECRET, applyGameEvent: storeGameEvent }
    );
};
