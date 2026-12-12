'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { parseCcSheetPointer } = require('../utils/cc_sheet_source');

const COPY_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abc';
const NOW = Date.parse('2026-12-14T12:00:00Z');

test('reads the current copy id and timestamps from the pointer row', () => {
    const pointer = parseCcSheetPointer(
        [[COPY_ID, '2026-12-14T11:05:00.000Z', '2026-12-14T10:30:00.000Z']],
        NOW,
    );
    assert.deepStrictEqual(pointer, {
        spreadsheetId: COPY_ID,
        copiedAt: new Date('2026-12-14T11:05:00.000Z'),
        sourceUpdatedAt: new Date('2026-12-14T10:30:00.000Z'),
        stale: false,
    });
});

test('flags a copy older than 8 days as stale', () => {
    const pointer = parseCcSheetPointer([[COPY_ID, '2026-12-05T11:00:00.000Z', '']], NOW);
    assert.strictEqual(pointer.stale, true);
    assert.strictEqual(pointer.sourceUpdatedAt, null);
});

test('rejects an empty pointer sheet', () => {
    assert.throws(() => parseCcSheetPointer([], NOW), /pointer sheet is empty/);
});

test('rejects a cell that is not a spreadsheet id', () => {
    assert.throws(
        () => parseCcSheetPointer([['https://docs.google.com/x', '2026-12-14T11:05:00.000Z']], NOW),
        /not a spreadsheet id/,
    );
});

test('rejects a missing or bad copied-at time', () => {
    assert.throws(() => parseCcSheetPointer([[COPY_ID, 'soon']], NOW), /copied-at time/);
});
