'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { parseIdeas, pickPool, renderEntry, nextIdea } = require('../utils/video_ideas');

const entry = ({ id, name, keys, priority, solo, table }) => [
    `### **ENTRY: ${id} \u2014 ${name}**`,
    '',
    `KEYS: ${keys}`,
    '',
    `PRIORITY: ${priority}`,
    '',
    `SOLO: ${solo} \u2014 note.`,
    '',
    `**THE VIDEO.** Video for ${id}.`,
    '',
    '**SHOT LIST (13s)**',
    '',
    table,
    '',
    '**TAGS.** \\#gymclassvr \\#vr',
    '',
    'RULES: Set it up with a friend. \\#gymclassvr is mandatory.',
    '',
].join('\n');

const SEP_AFTER_FIRST = [
    '| 0.0\u20131.0 | Circling | \u2014 | room tone |',
    '| :---- | :---- | :---- | :---- |',
    '| 1.0\u20134.0 | He rushes | HE RUSHED ME | his audio |',
].join('\n');

const EMPTY_HEADER = [
    '|  |  |  |  |',
    '| :---- | :---- | :---- | :---- |',
    '| 0.0\u20132.0 | Shot goes up | DEEP | crowd |',
].join('\n');

const DOC = [
    '# **LIBRARY**',
    '## **HOW THIS DOC IS BUILT**',
    '\\- Nothing matches, return ENTRY: FALLBACK-ANY-01.',
    '# **BOXING**',
    entry({ id: 'BOXING-01', name: 'ONE PUNCH', keys: 'boxing, ko', priority: 'MEDIUM', solo: 'NO', table: SEP_AFTER_FIRST }),
    entry({ id: 'BOXING-02', name: 'CHALLENGER', keys: 'boxing, hype', priority: 'HIGH', solo: 'NO', table: SEP_AFTER_FIRST }),
    '# **ANY SPORT**',
    entry({ id: 'FALLBACK-ANY-01', name: 'CLEAN MOMENT', keys: 'any', priority: 'LOW', solo: 'NO', table: EMPTY_HEADER }),
    entry({ id: 'BASKETBALL-01', name: 'DEEP THREE', keys: 'basketball, range', priority: 'HIGH (only while new)', solo: 'YES', table: EMPTY_HEADER }),
    '# **SOLO**',
    entry({ id: 'SOLO-01', name: 'ALONE', keys: 'solo, trick shot', priority: 'LOW', solo: 'YES', table: EMPTY_HEADER }),
    '## **MAINTENANCE**',
    'Eight hard rules.',
].join('\n');

const ideas = parseIdeas(DOC);
const byId = (id) => ideas.find((e) => e.id === id);
const ids = (pool) => pool.map((e) => e.id);

test('parses every entry with its fields', () => {
    assert.deepStrictEqual(ids(ideas), ['BOXING-01', 'BOXING-02', 'FALLBACK-ANY-01', 'BASKETBALL-01', 'SOLO-01']);
    assert.deepStrictEqual(byId('BOXING-01').keys, ['boxing', 'ko']);
    assert.strictEqual(byId('BASKETBALL-01').priority, 'HIGH');
    assert.strictEqual(byId('BASKETBALL-01').solo, true);
    assert.strictEqual(byId('BOXING-01').solo, false);
    assert.strictEqual(byId('BOXING-01').name, 'ONE PUNCH');
});

test('rendered body drops RULES and later sections, unescapes, and turns table rows into bullets', () => {
    const text = renderEntry(byId('BOXING-01'));
    assert.ok(!text.includes('RULES:'));
    assert.ok(!text.includes('\\#'));
    assert.ok(!text.includes(':----'));
    assert.ok(text.includes('- 0.0\u20131.0 | Circling | \u2014 | room tone'));
    assert.ok(text.includes('- 1.0\u20134.0 | He rushes | HE RUSHED ME | his audio'));
    assert.ok(text.startsWith('## ONE PUNCH'));

    const last = renderEntry(byId('SOLO-01'));
    assert.ok(!last.includes('MAINTENANCE'));
    assert.ok(!/^- \|/m.test(last), 'empty header row is skipped');
});

test('sport picks entries whose keys name it, HIGH first', () => {
    assert.deepStrictEqual(ids(pickPool(ideas, { sport: 'boxing', solo: false }).pool), ['BOXING-02', 'BOXING-01']);
});

test('no sport picks HIGH priority entries', () => {
    assert.deepStrictEqual(ids(pickPool(ideas, { sport: null, solo: false }).pool), ['BOXING-02', 'BASKETBALL-01']);
});

test('solo keeps only SOLO: YES entries', () => {
    const { pool, note } = pickPool(ideas, { sport: 'basketball', solo: true });
    assert.deepStrictEqual(ids(pool), ['BASKETBALL-01']);
    assert.strictEqual(note, null);
});

test('solo with no solo idea for the sport says so and serves any solo entry', () => {
    const { pool, note } = pickPool(ideas, { sport: 'boxing', solo: true });
    assert.deepStrictEqual(ids(pool), ['BASKETBALL-01', 'SOLO-01']);
    assert.match(note, /No solo idea for boxing yet/);
});

test('nothing matches falls back to FALLBACK-ANY-01', () => {
    assert.deepStrictEqual(ids(pickPool(ideas, { sport: 'frisbee', solo: false }).pool), ['FALLBACK-ANY-01']);
});

test('nextIdea round-robins per sport and players', () => {
    const counters = {};
    const a = nextIdea(ideas, { sport: 'boxing', solo: false }, counters);
    const b = nextIdea(ideas, { sport: 'boxing', solo: false }, a.counters);
    const c = nextIdea(ideas, { sport: 'boxing', solo: false }, b.counters);
    assert.deepStrictEqual([a.entry.id, b.entry.id, c.entry.id], ['BOXING-02', 'BOXING-01', 'BOXING-02']);
    assert.deepStrictEqual(counters, {}, 'input counters are not mutated');
});

test('/cc video-idea is limited to Roy and Dom', async () => {
    const command = require('../commands/content_creator/cc_video_idea');
    const { VIDEO_IDEAS_ALLOWED_IDS } = require('../config/constants');
    assert.ok(VIDEO_IDEAS_ALLOWED_IDS.includes('470925973794062336'), 'Dom is allowed');

    const replies = [];
    const interaction = {
        user: { id: '111' },
        reply: async (payload) => replies.push(payload),
        deferReply: async () => assert.fail('must not reach the idea lookup'),
    };
    await command.execute(interaction);
    assert.strictEqual(replies.length, 1);
    assert.match(replies[0].content, /limited/);
});
