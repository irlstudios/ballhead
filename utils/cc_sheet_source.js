'use strict';

// The GC Mobile - CC sheet's owner left the company, so nobody can share it
// with the bot. Roy's Google account copies it once a week right after GC
// mobile refreshes it (scripts/apps_script/cc_sheet_weekly_copy.gs), trashes
// the previous copy, and writes the new copy's id into a small pointer sheet
// that is shared with the bot. Read the CC data from the copy this returns,
// never from a hardcoded id: the copy's id changes every week.

const { CC_SHEET_POINTER_ID } = require('../config/constants');
const { getSheetsClient, getCachedValues } = require('./sheets_cache');
const logger = require('./logger');

const POINTER_RANGE = 'A1:C1';
const POINTER_TTL_MS = 10 * 60 * 1000;
const STALE_AFTER_MS = 8 * 24 * 60 * 60 * 1000;
const SPREADSHEET_ID_PATTERN = /^[A-Za-z0-9_-]{25,}$/;

const parseTime = (value) => {
    const time = new Date(String(value || '').trim());
    return Number.isNaN(time.getTime()) ? null : time;
};

// rows: the pointer sheet's A1:C1 values (copy id, copied at, source updated at).
function parseCcSheetPointer(rows, now = Date.now()) {
    const [row] = rows || [];
    if (!row || !row[0]) {
        throw new Error('CC sheet pointer sheet is empty: has the weekly copy script run yet?');
    }
    const spreadsheetId = String(row[0]).trim();
    if (!SPREADSHEET_ID_PATTERN.test(spreadsheetId)) {
        throw new Error(`CC sheet pointer A1 is not a spreadsheet id: ${spreadsheetId}`);
    }
    const copiedAt = parseTime(row[1]);
    if (!copiedAt) {
        throw new Error(`CC sheet pointer B1 is not a valid copied-at time: ${row[1]}`);
    }
    return {
        spreadsheetId,
        copiedAt,
        sourceUpdatedAt: parseTime(row[2]),
        stale: now - copiedAt.getTime() > STALE_AFTER_MS,
    };
}

async function getCurrentCcSheet() {
    if (!CC_SHEET_POINTER_ID) {
        throw new Error('CC_SHEET_POINTER_ID is not set');
    }
    const sheets = await getSheetsClient();
    const values = await getCachedValues({
        sheets,
        spreadsheetId: CC_SHEET_POINTER_ID,
        ranges: [POINTER_RANGE],
        ttlMs: POINTER_TTL_MS,
    });
    const pointer = parseCcSheetPointer(values.get(POINTER_RANGE));
    if (pointer.stale) {
        logger.warn(`[CC sheet] Weekly copy is stale (copied ${pointer.copiedAt.toISOString()}); check the Apps Script trigger`);
    }
    return pointer;
}

module.exports = { parseCcSheetPointer, getCurrentCcSheet };
