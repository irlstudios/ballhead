'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { formatRepLine, repLine } = require('../utils/rep_summary');

test('formatRepLine shows season, total and level', () => {
    assert.strictEqual(formatRepLine({ season: 1, total: 12, level: 2 }), '**Rep (Season 1):** 12 rep, Level 2');
    assert.strictEqual(formatRepLine({ season: 1, total: 3, level: 0 }), '**Rep (Season 1):** 3 rep, no level yet');
    assert.strictEqual(formatRepLine(null), '**Rep:** none yet');
});

test('repLine reads the rep tables and never throws', async () => {
    const rows = [{ season: 1, total: 25, level: 4 }];
    assert.strictEqual(await repLine('u1', async () => ({ rows })), '**Rep (Season 1):** 25 rep, Level 4');
    assert.strictEqual(await repLine('u1', async () => ({ rows: [] })), '**Rep:** none yet');
    assert.strictEqual(await repLine('u1', async () => { throw new Error('relation "rep_events" does not exist'); }), '**Rep:** unavailable');
});
