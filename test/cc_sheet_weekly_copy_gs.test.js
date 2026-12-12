'use strict';

// Runs scripts/apps_script/cc_sheet_weekly_copy.gs in a vm with fake Apps
// Script services, to check when it copies and that it only trashes last
// week's copy after the pointer already names the new one.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'apps_script', 'cc_sheet_weekly_copy.gs'), 'utf8');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-14T15:00:00Z');

function load({ sourceUpdated, props = {}, copyTabs = 1 }) {
    const events = [];
    const store = { folderId: 'folder', pointerId: 'pointer', ...props };
    let copies = 0;
    const file = (id) => ({
        getId: () => id,
        setTrashed: () => events.push(`trash ${id}`),
    });
    const context = {
        Utilities: { formatDate: () => '2026-12-14' },
        Logger: { log: () => {} },
        DriveApp: {
            getFileById: (id) => (id === 'src'
                ? {
                    getName: () => 'GC Mobile - CC',
                    getLastUpdated: () => new Date(sourceUpdated),
                    makeCopy: () => {
                        copies += 1;
                        events.push(`copy new${copies}`);
                        return file(`new${copies}`);
                    },
                }
                : file(id)),
            getFolderById: () => ({}),
        },
        SpreadsheetApp: {
            openById: (id) => ({
                getSheets: () => (id === 'pointer'
                    ? [{ getRange: () => ({ setValues: (v) => events.push(`pointer ${v[0][0]}`) }) }]
                    : new Array(copyTabs).fill({})),
            }),
            flush: () => {},
        },
        props: {
            getProperty: (k) => (k in store ? store[k] : null),
            setProperties: (o) => Object.assign(store, o),
            deleteProperty: (k) => delete store[k],
        },
    };
    vm.createContext(context);
    vm.runInContext(`${SOURCE}\nCONFIG.SOURCE_ID = 'src';`, context);
    return { run: () => context.copyIfRefreshed_(context.props, NOW), events, store };
}

const lastWeek = { currentCopyId: 'old', lastCopyAt: String(NOW - 7 * DAY), lastSourceUpdated: String(NOW - 7 * DAY - HOUR) };

test('copies after a settled refresh, points at it, then trashes the old copy', () => {
    const s = load({ sourceUpdated: NOW - HOUR, props: lastWeek });
    s.run();
    assert.deepStrictEqual(s.events, ['copy new1', 'pointer new1', 'trash old']);
    assert.strictEqual(s.store.currentCopyId, 'new1');
    assert.strictEqual(s.store.lastSourceUpdated, String(NOW - HOUR));
});

test('waits while the refresh may still be writing', () => {
    const s = load({ sourceUpdated: NOW - 10 * 60 * 1000, props: lastWeek });
    s.run();
    assert.deepStrictEqual(s.events, []);
});

test('does nothing when the source has not changed since the last copy', () => {
    const s = load({ sourceUpdated: NOW - 7 * DAY - HOUR, props: lastWeek });
    s.run();
    assert.deepStrictEqual(s.events, []);
});

test('copies at most once a week even if the source refreshes daily', () => {
    const s = load({ sourceUpdated: NOW - HOUR, props: { ...lastWeek, lastCopyAt: String(NOW - 2 * DAY) } });
    s.run();
    assert.deepStrictEqual(s.events, []);
});

test('first run copies with nothing to trash', () => {
    const s = load({ sourceUpdated: NOW - HOUR });
    s.run();
    assert.deepStrictEqual(s.events, ['copy new1', 'pointer new1']);
});

test('a broken copy is trashed and last week\'s copy stays current', () => {
    const s = load({ sourceUpdated: NOW - HOUR, props: lastWeek, copyTabs: 0 });
    assert.throws(() => s.run(), /no tabs/);
    assert.deepStrictEqual(s.events, ['copy new1', 'trash new1']);
    assert.strictEqual(s.store.currentCopyId, 'old');
});
