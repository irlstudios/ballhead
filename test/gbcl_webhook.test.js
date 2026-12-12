'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');

const { verifySignature, parseEvent, discordPlayerIds, handleRequest } = require('../lambdas/gbcl_webhook/webhook');

const SECRET = 'test-secret';
const TS = '1797000000';
const QUIET = { error() {}, warn() {}, info() {} };

function sign(rawBody, { secret = SECRET, timestamp = TS, encoding = 'hex' } = {}) {
    return 'v1=' + crypto.createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest(encoding);
}

function gameEvent(overrides = {}) {
    return {
        id: 'evt_1',
        sequence: 10,
        type: 'game.final',
        api_version: 1,
        created_at: '2026-12-09T03:00:00Z',
        game: { id: 197, season: 7, winner_team_id: 4 },
        box_score: [{ id: 1, name: 'RJ', points: 30 }],
        ...overrides,
    };
}

function request(body, { signature, timestamp = TS, method = 'POST', headerCase = (h) => h } = {}) {
    const rawBody = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    return {
        method,
        rawBody,
        headers: {
            [headerCase('x-gbcl-timestamp')]: timestamp,
            [headerCase('x-gbcl-signature')]: signature ?? sign(rawBody, { timestamp }),
        },
    };
}

function deps(overrides = {}) {
    const calls = [];
    return {
        calls,
        secret: SECRET,
        logger: QUIET,
        applyGameEvent: async (evt) => {
            calls.push(evt);
            return { applied: true };
        },
        ...overrides,
    };
}

const bodyOf = (res) => JSON.parse(res.body);

// --- verifySignature ---------------------------------------------------------

test('accepts a hex signature over timestamp.rawBody', () => {
    const rawBody = Buffer.from('{"a":1}');
    assert.strictEqual(verifySignature({ secret: SECRET, timestamp: TS, signature: sign(rawBody), rawBody }), true);
});

test('accepts a base64 signature', () => {
    const rawBody = Buffer.from('{"a":1}');
    const signature = sign(rawBody, { encoding: 'base64' });
    assert.strictEqual(verifySignature({ secret: SECRET, timestamp: TS, signature, rawBody }), true);
});

test('rejects a signature made with another secret', () => {
    const rawBody = Buffer.from('{"a":1}');
    const signature = sign(rawBody, { secret: 'other' });
    assert.strictEqual(verifySignature({ secret: SECRET, timestamp: TS, signature, rawBody }), false);
});

test('rejects when the body or timestamp was changed after signing', () => {
    const rawBody = Buffer.from('{"a":1}');
    const signature = sign(rawBody);
    assert.strictEqual(verifySignature({ secret: SECRET, timestamp: TS, signature, rawBody: Buffer.from('{"a":2}') }), false);
    assert.strictEqual(verifySignature({ secret: SECRET, timestamp: '1797000001', signature, rawBody }), false);
});

test('rejects missing, unversioned and malformed signatures without throwing', () => {
    const rawBody = Buffer.from('{}');
    for (const signature of [undefined, '', 'v1=', 'v1=zz', sign(rawBody).slice(3), 'v2=' + sign(rawBody).slice(3)]) {
        assert.strictEqual(verifySignature({ secret: SECRET, timestamp: TS, signature, rawBody }), false);
    }
    assert.strictEqual(verifySignature({ secret: SECRET, timestamp: undefined, signature: sign(rawBody), rawBody }), false);
    assert.strictEqual(verifySignature({ secret: '', timestamp: TS, signature: sign(rawBody, { secret: '' }), rawBody }), false);
});

// --- parseEvent --------------------------------------------------------------

test('parses a game event into its routing fields', () => {
    const parsed = parseEvent(Buffer.from(JSON.stringify(gameEvent())));
    assert.strictEqual(parsed.ok, true);
    assert.strictEqual(parsed.event.type, 'game.final');
    assert.strictEqual(parsed.event.eventId, 'evt_1');
    assert.strictEqual(parsed.event.sequence, 10);
    assert.strictEqual(parsed.event.gameId, '197');
    assert.deepStrictEqual(parsed.event.payload.box_score, [{ id: 1, name: 'RJ', points: 30 }]);
});

test('ping needs no game or sequence', () => {
    const parsed = parseEvent(Buffer.from('{"id":"evt_p","type":"ping"}'));
    assert.strictEqual(parsed.ok, true);
    assert.strictEqual(parsed.event.type, 'ping');
});

test('rejects bodies that are not a JSON object with a type', () => {
    for (const raw of ['', 'not json', '[]', 'null', '{"sequence":1}', '{"type":5}']) {
        assert.strictEqual(parseEvent(Buffer.from(raw)).ok, false, raw);
    }
});

test('rejects game events without a usable game id or sequence', () => {
    const bad = [
        gameEvent({ game: undefined }),
        gameEvent({ game: { id: '' } }),
        gameEvent({ game: { id: { nested: 1 } } }),
        gameEvent({ sequence: undefined }),
        gameEvent({ sequence: '10' }),
        gameEvent({ sequence: 1.5 }),
        gameEvent({ sequence: -1 }),
    ];
    for (const body of bad) {
        assert.strictEqual(parseEvent(Buffer.from(JSON.stringify(body))).ok, false, JSON.stringify(body));
    }
});

// --- handleRequest -----------------------------------------------------------

test('game.final is stored as final with the full payload', async () => {
    const d = deps();
    const res = await handleRequest(request(gameEvent()), d);
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(bodyOf(res), { ok: true, applied: true });
    assert.strictEqual(d.calls.length, 1);
    assert.strictEqual(d.calls[0].status, 'final');
    assert.strictEqual(d.calls[0].gameId, '197');
    assert.strictEqual(d.calls[0].sequence, 10);
    assert.strictEqual(d.calls[0].eventId, 'evt_1');
    assert.strictEqual(d.calls[0].payload.game.winner_team_id, 4);
});

test('game.updated is stored as final and game.withdrawn as withdrawn', async () => {
    const d = deps();
    await handleRequest(request(gameEvent({ type: 'game.updated', sequence: 11 })), d);
    await handleRequest(request(gameEvent({ type: 'game.withdrawn', sequence: 12 })), d);
    assert.deepStrictEqual(d.calls.map((c) => [c.status, c.sequence]), [['final', 11], ['withdrawn', 12]]);
});

test('a stale or repeated event still gets a 2xx so the sender stops retrying', async () => {
    const d = deps({ applyGameEvent: async () => ({ applied: false }) });
    const res = await handleRequest(request(gameEvent()), d);
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(bodyOf(res), { ok: true, applied: false });
});

test('ping returns 200 without touching the store', async () => {
    const d = deps();
    const res = await handleRequest(request({ id: 'evt_p', type: 'ping' }), d);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(d.calls.length, 0);
});

test('unknown event types are acknowledged and ignored', async () => {
    const d = deps();
    const res = await handleRequest(request({ id: 'evt_x', type: 'season.started' }), d);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(bodyOf(res).ignored, true);
    assert.strictEqual(d.calls.length, 0);
});

test('header names are matched case-insensitively', async () => {
    const d = deps();
    const res = await handleRequest(request(gameEvent(), { headerCase: (h) => h.toUpperCase() }), d);
    assert.strictEqual(res.statusCode, 200);
});

test('a bad signature is rejected before the body is parsed or stored', async () => {
    const d = deps();
    const res = await handleRequest(request(gameEvent(), { signature: 'v1=' + 'a'.repeat(64) }), d);
    assert.strictEqual(res.statusCode, 401);
    assert.strictEqual(d.calls.length, 0);
});

test('fails closed when no signing secret is configured', async () => {
    const d = deps({ secret: undefined });
    const res = await handleRequest(request(gameEvent()), d);
    assert.strictEqual(res.statusCode, 503);
    assert.strictEqual(d.calls.length, 0);
});

test('non-POST methods are rejected', async () => {
    const res = await handleRequest(request(gameEvent(), { method: 'GET' }), deps());
    assert.strictEqual(res.statusCode, 405);
});

test('a signed but malformed body is a 400', async () => {
    const res = await handleRequest(request('{"type":"game.final"}'), deps());
    assert.strictEqual(res.statusCode, 400);
});

test('a store failure is a 500 so the sender retries, and leaks no detail', async () => {
    const d = deps({ applyGameEvent: async () => { throw new Error('connection refused to db-host'); } });
    const res = await handleRequest(request(gameEvent()), d);
    assert.strictEqual(res.statusCode, 500);
    assert.ok(!res.body.includes('db-host'));
});

// --- GBCL's sample payload (sent 2026-12-09) ---------------------------------

const SAMPLE = require('./fixtures/gbcl_game_final.json');

test('the sample game.final from GBCL is stored with its linked Discord players', async () => {
    const d = deps();
    const res = await handleRequest(request(SAMPLE), d);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(d.calls[0].gameId, '902');
    assert.strictEqual(d.calls[0].sequence, 1042);
    assert.strictEqual(d.calls[0].eventId, 'evt_1042');
    assert.strictEqual(d.calls[0].status, 'final');
    assert.strictEqual(d.calls[0].payload.game.home_score, 61);
    // Player Two has discord_id null, so only one player can be counted.
    assert.deepStrictEqual(d.calls[0].playerIds, ['123456789012345678']);
});

test('discordPlayerIds keeps valid ids once and drops everything else', () => {
    const rows = [
        { player: { discord_id: '111111111111111111' } },
        { player: { discord_id: '111111111111111111' } },
        { player: { discord_id: Number('222222222222222222') } },
        { player: { discord_id: null } },
        { player: { discord_id: 'not-an-id' } },
        { player: { discord_id: '123' } },
        { player: {} },
        {},
        null,
        { player: { discord_id: '333333333333333333' } },
    ];
    assert.deepStrictEqual(discordPlayerIds(rows), ['111111111111111111', '333333333333333333']);
});

test('discordPlayerIds tolerates a missing or malformed box score', () => {
    for (const boxScore of [undefined, null, {}, 'x', 5]) {
        assert.deepStrictEqual(discordPlayerIds(boxScore), []);
    }
});

test('a withdrawn game carries no players', async () => {
    const d = deps();
    await handleRequest(request({ ...SAMPLE, type: 'game.withdrawn', sequence: 1043 }), d);
    assert.deepStrictEqual(d.calls[0].playerIds, []);
});
