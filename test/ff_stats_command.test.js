'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

// The command destructures these at load time, so stub them before requiring it.
const sheetsCache = require('../utils/sheets_cache');
const ffSheet = require('../utils/ff_sheet');

const TABS = {
    'Season 48': [
        ['Name', 'Points', 'Blocks', 'Steals', 'Wins', 'Games Played', 'MMR', 'DiscordID'],
        ['LINKED', '10', '2', '1', '3', '5', '4000', '100'],
        ['THE GOODEST', '20', '2', '1', '3', '5', '4000', ''],
    ],
    'Discord IDs': [
        ['What is your in game username?', 'What is your discord ID', 'Timestamp'],
        ['Oldest', '200'],
        ['DameTime|', '200'],
        ['Tick`Name', ' 200 '],
        ['DameTime|', '200'],
        ['Newest', '200'],
        ['x'.repeat(5000), '400'],
    ],
};
sheetsCache.getSheetsClient = async () => ({});
ffSheet.getActiveSeason = async () => ({ title: 'Season 48', number: 48 });
ffSheet.getTabRows = async (_sheets, title) => TABS[title];

const { execute } = require('../commands/friendly_fire/friendly_fire_stats');

async function replyFor(callerId, target = null) {
    let reply;
    await execute({
        createdTimestamp: Date.now(),
        user: { id: callerId, username: 'caller' },
        options: { getUser: () => target },
        deferReply: async () => {},
        editReply: async (payload) => { reply = payload; },
    });
    return JSON.stringify(reply.components.map((c) => c.toJSON()));
}

test('registered but unlinked: names the season, the registered names and how to fix it', async () => {
    const text = await replyFor('200');
    assert.match(text, /No Season 48 stats/);
    assert.ok(text.includes('`Newest`, `DameTime|`, `TickName`'), text);
    assert.ok(!text.includes('Oldest'), 'only the latest 3 names are shown');
    assert.match(text, /forms\.gle/);
    assert.doesNotMatch(text, /signup was received/);
});

test('an oversized form name cannot push the reply past the Discord text limit', async () => {
    const text = await replyFor('400');
    assert.ok(text.includes(`\`${'x'.repeat(64)}\``));
});

test('looking up someone else does not call it your signup', async () => {
    const text = await replyFor('999', { id: '200', username: 'dame' });
    assert.match(text, /No Season 48 stats under dame's registered/);
    assert.doesNotMatch(text, /your|forms\.gle/i);
});

test('linked and never-registered members get the same replies as before', async () => {
    assert.match(await replyFor('100'), /## LINKED/);
    assert.match(await replyFor('300'), /You haven't signed up yet/);
});
