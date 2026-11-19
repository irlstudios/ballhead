'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { setImmediate } = require('node:timers');

// Stub the Sheets client through the require cache so the writer runs without Google.
const state = { columnA: [], rowCount: 1000, updates: [], grids: [] };
const fakeSheets = {
    spreadsheets: {
        get: async () => ({ data: { sheets: [{ properties: { sheetId: 0, title: 'Session Stats', gridProperties: { rowCount: state.rowCount } } }] } }),
        batchUpdate: async ({ requestBody }) => {
            state.grids.push(...requestBody.requests);
            state.rowCount += requestBody.requests[0].appendDimension.length;
        },
        values: {
            get: async ({ range }) => (range.endsWith('A1:Q1')
                ? { data: { values: [new Array(17).fill('h')] } }
                : { data: { values: state.columnA.map((v) => (v ? [v] : [])) } }),
            update: async ({ range, requestBody }) => {
                // Yield first so two concurrent writers would both read column A before either lands.
                await new Promise((resolve) => setImmediate(resolve));
                if (range.endsWith('A1:Q1')) return;
                state.updates.push(range);
                state.columnA.push(requestBody.values[0][0]);
            },
        },
    },
};
const file = require.resolve(path.join('..', 'utils/sheets_cache'));
require.cache[file] = { id: file, filename: file, loaded: true, exports: { getSheetsClient: async () => fakeSheets } };

const { appendSessionRow } = require('../utils/host_session_sheet');

const session = { id: 1, endedAt: '2026-11-19T22:29:05Z', hostName: 'h', hostId: '1' };

beforeEach(() => Object.assign(state, { columnA: ['Date', 'd', 'd'], rowCount: 1000, updates: [], grids: [] }));

// Regression: values.append detected a stray block in column F and wrote every
// row from 11/14 onward five columns right, hiding them from the Dashboard.
test('writes to column A on the row after the last date, whatever sits in other columns', async () => {
    assert.strictEqual(await appendSessionRow({ session, summary: {} }), true);
    assert.deepStrictEqual(state.updates, ['\'Session Stats\'!A4:Q4']);
});

test('concurrent writes land on separate rows', async () => {
    await Promise.all([1, 2, 3].map(() => appendSessionRow({ session, summary: {} })));
    assert.deepStrictEqual(state.updates, ['\'Session Stats\'!A4:Q4', '\'Session Stats\'!A5:Q5', '\'Session Stats\'!A6:Q6']);
});

test('grows the grid when the next row is past the end of the tab', async () => {
    state.rowCount = 3;
    assert.strictEqual(await appendSessionRow({ session, summary: {} }), true);
    assert.strictEqual(state.grids.length, 1);
    assert.ok(state.rowCount >= 4);
    assert.deepStrictEqual(state.updates, ['\'Session Stats\'!A4:Q4']);
});
