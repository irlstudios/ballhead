'use strict';

const crypto = require('node:crypto');

// Pure request handling for the GBCL results webhook: signature check, body
// validation and routing. No AWS or DB code here so every rule is unit-tested
// (test/gbcl_webhook.test.js); index.js wires in the real store.

const SIGNATURE_PREFIX = 'v1=';
const HEX_SHA256 = /^[0-9a-f]{64}$/i;
const SHA256_BYTES = 32;

// game.updated carries the full current data, so it is stored the same way as
// game.final; the sequence check in the store decides which one wins.
const STATUS_BY_TYPE = Object.freeze({
    'game.final': 'final',
    'game.updated': 'final',
    'game.withdrawn': 'withdrawn',
});

// X-GBCL-Signature: v1=<HMAC-SHA256(secret, timestamp + "." + raw_body)>.
// GBCL did not say whether the digest is hex or base64, so both are accepted.
// ponytail: no timestamp freshness window. Their retries run up to 6 hours and
// may reuse the original timestamp; a replayed event is a no-op anyway because
// the store only applies a sequence newer than the one it holds.
function verifySignature({ secret, timestamp, signature, rawBody }) {
    if (!secret || !timestamp || typeof signature !== 'string' || !signature.startsWith(SIGNATURE_PREFIX)) {
        return false;
    }
    const given = signature.slice(SIGNATURE_PREFIX.length);
    const provided = Buffer.from(given, HEX_SHA256.test(given) ? 'hex' : 'base64');
    if (provided.length !== SHA256_BYTES) {
        return false;
    }
    const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest();
    return crypto.timingSafeEqual(provided, expected);
}

function invalid(message) {
    return Object.freeze({ ok: false, message });
}

function parseEvent(rawBody) {
    let body;
    try {
        body = JSON.parse(rawBody.toString('utf8'));
    } catch {
        return invalid('Body is not valid JSON.');
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body) || typeof body.type !== 'string') {
        return invalid('Body must be a JSON object with a string "type".');
    }
    const eventId = body.id === undefined || body.id === null ? null : String(body.id);
    if (!(body.type in STATUS_BY_TYPE)) {
        return { ok: true, event: { type: body.type, eventId, payload: body } };
    }
    const rawGameId = body.game?.id;
    const gameId = typeof rawGameId === 'string' || typeof rawGameId === 'number' ? String(rawGameId) : '';
    if (gameId === '') {
        return invalid('Game events need "game.id".');
    }
    if (!Number.isSafeInteger(body.sequence) || body.sequence < 0) {
        return invalid('Game events need an integer "sequence".');
    }
    return { ok: true, event: { type: body.type, eventId, sequence: body.sequence, gameId, payload: body } };
}

// box_score[].player.discord_id is a string when the player linked Discord on
// GBCL's site and null otherwise. Only strings count: a snowflake sent as a
// JSON number has already lost precision.
const DISCORD_ID = /^\d{17,20}$/;

function discordPlayerIds(boxScore) {
    if (!Array.isArray(boxScore)) {
        return [];
    }
    const ids = boxScore
        .map((row) => row?.player?.discord_id)
        .filter((id) => typeof id === 'string' && DISCORD_ID.test(id));
    return [...new Set(ids)];
}

function respond(statusCode, body) {
    return {
        statusCode,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    };
}

function lowerCaseKeys(headers) {
    return Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
}

// Any 2xx tells GBCL the event was received; anything else makes them retry
// (30s, 2m, 1h, 6h). So only a failure worth retrying may return non-2xx.
async function handleRequest({ method, headers, rawBody }, { secret, applyGameEvent, logger = console }) {
    if (method !== 'POST') {
        return respond(405, { ok: false, error: 'Use POST.' });
    }
    if (!secret) {
        logger.error('[gbcl-webhook] GBCL_SIGNING_SECRET is not set; rejecting all events');
        return respond(503, { ok: false, error: 'Endpoint is not configured yet.' });
    }
    const h = lowerCaseKeys(headers);
    if (!verifySignature({ secret, timestamp: h['x-gbcl-timestamp'], signature: h['x-gbcl-signature'], rawBody })) {
        logger.warn('[gbcl-webhook] rejected request with a missing or invalid signature');
        return respond(401, { ok: false, error: 'Invalid signature.' });
    }
    const parsed = parseEvent(rawBody);
    if (!parsed.ok) {
        logger.warn(`[gbcl-webhook] rejected signed body: ${parsed.message}`);
        return respond(400, { ok: false, error: parsed.message });
    }
    const { type, eventId, sequence, gameId, payload } = parsed.event;
    if (type === 'ping') {
        return respond(200, { ok: true, pong: true });
    }
    const status = STATUS_BY_TYPE[type];
    if (!status) {
        logger.warn(`[gbcl-webhook] ignoring unknown event type "${type}" (event ${eventId})`);
        return respond(200, { ok: true, ignored: true });
    }
    try {
        const playerIds = status === 'final' ? discordPlayerIds(payload.box_score) : [];
        const { applied } = await applyGameEvent({ gameId, sequence, status, eventId, payload, playerIds });
        logger.info(`[gbcl-webhook] ${type} game=${gameId} seq=${sequence} event=${eventId} players=${playerIds.length} applied=${applied}`);
        return respond(200, { ok: true, applied });
    } catch (error) {
        logger.error(`[gbcl-webhook] failed to store ${type} game=${gameId} seq=${sequence} event=${eventId}:`, error);
        return respond(500, { ok: false, error: 'Could not store the event. Please retry.' });
    }
}

module.exports = { verifySignature, parseEvent, discordPlayerIds, handleRequest };
