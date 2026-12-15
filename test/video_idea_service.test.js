'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { parseIdeas } = require('../utils/video_ideas');
const { getVideoIdea, FRESH_LABEL, LIBRARY_LABEL } = require('../utils/video_idea_service');

const FRESH = fs.readFileSync(path.join(__dirname, 'fixtures', 'video_idea_fresh.md'), 'utf8');
const FRESH_SOLO = FRESH.replace('SOLO: NO - needs one other player.', 'SOLO: YES')
    .replace('KEYS: boxing, ko, counter', 'KEYS: basketball, solo');
const FRESH_SOLO_BOXING = FRESH.replace('SOLO: NO - needs one other player.', 'SOLO: YES');

const libraryEntry = (id, keys, priority, solo) => [
    `### **ENTRY: ${id} - NAME ${id}**`, '', `KEYS: ${keys}`, '', `PRIORITY: ${priority}`, '', `SOLO: ${solo}`, '',
    `**THE VIDEO.** Video ${id}.`, '', 'RULES: x', '',
].join('\n');

const LIBRARY = parseIdeas([
    '# **LIB**',
    libraryEntry('BOXING-01', 'boxing', 'HIGH', 'NO'),
    libraryEntry('BASKETBALL-01', 'basketball', 'HIGH', 'YES'),
    libraryEntry('FALLBACK-ANY-01', 'any', 'LOW', 'NO'),
].join('\n'));

const posts = (n) => Array.from({ length: n }, (_, i) => ({
    platform: 'tiktok', date: new Date('2026-12-06T00:00:00Z'), caption: `boxing clip ${i} #gymclassvr`,
    durationSec: 13, views: 1000 - i, quality: 4, url: `https://t/${i}`, author: `zz${i}creator`,
}));

const fakeClient = (reply) => {
    const prompts = [];
    const create = async (params) => {
        prompts.push(params.messages[0].content);
        if (reply instanceof Error) throw reply;
        return { stop_reason: 'end_turn', content: [{ type: 'text', text: reply }], usage: { input_tokens: 1, output_tokens: 1 } };
    };
    return { prompts, beta: { messages: { create } } };
};

const deps = (overrides = {}) => ({
    loadIdeas: async () => ({ entries: LIBRARY, header: 'HARD RULES' }),
    loadWinnerPool: async () => posts(10),
    getClient: () => fakeClient(FRESH),
    getLibraryIdea: async () => ({ text: 'LIBRARY TEXT', note: null }),
    ...overrides,
});

test('serves a fresh idea when everything works', async () => {
    const idea = await getVideoIdea({ sport: 'boxing', solo: false }, deps());
    assert.strictEqual(idea.label, FRESH_LABEL);
    assert.strictEqual(idea.note, null);
    assert.ok(idea.text.startsWith('## THE COUNTER THAT ENDS IT'));
});

test('falls back to the library in every failure case', async () => {
    const cases = {
        'no client': { getClient: () => null },
        'sheet fails': { loadWinnerPool: async () => { throw new Error('CC_SHEET_POINTER_ID is not set'); } },
        'pool too small': { loadWinnerPool: async () => posts(4) },
        'claude rejects': { getClient: () => fakeClient(new Error('timeout')) },
        'claude returns prose': { getClient: () => fakeClient(`Sure! Here it is:\n${FRESH}`) },
    };
    for (const [name, override] of Object.entries(cases)) {
        const idea = await getVideoIdea({ sport: 'boxing', solo: false }, deps(override));
        assert.strictEqual(idea.label, LIBRARY_LABEL, name);
        assert.strictEqual(idea.text, 'LIBRARY TEXT', name);
    }
});

test('solo boxing writes a sport-free solo idea and says so', async () => {
    const client = fakeClient(FRESH_SOLO);
    const idea = await getVideoIdea({ sport: 'boxing', solo: true }, deps({ getClient: () => client }));
    assert.strictEqual(idea.label, FRESH_LABEL);
    assert.match(idea.note, /No solo idea for boxing yet/);
    assert.ok(client.prompts[0].includes('Sport: any'));
    assert.ok(!client.prompts[0].includes('Sport: boxing'));
    assert.ok(client.prompts[0].includes('NAME BASKETBALL-01'), 'solo library entries are the examples');
    assert.ok(client.prompts[0].includes('Do not write a boxing idea'));
});

test('solo boxing never serves a fresh boxing idea', async () => {
    const idea = await getVideoIdea({ sport: 'boxing', solo: true }, deps({ getClient: () => fakeClient(FRESH_SOLO_BOXING) }));
    assert.strictEqual(idea.label, LIBRARY_LABEL);
});

test('falls back when generation passes the deadline', async () => {
    const started = Date.now();
    const idea = await getVideoIdea(
        { sport: 'boxing', solo: false },
        deps({ loadWinnerPool: () => new Promise(() => {}), deadlineMs: 50 })
    );
    assert.strictEqual(idea.label, LIBRARY_LABEL);
    assert.ok(Date.now() - started < 2000);
});

test('the avoid list carries the last generated names', async () => {
    const client = fakeClient(FRESH);
    const d = deps({ getClient: () => client });
    await getVideoIdea({ sport: 'football', solo: false }, d);
    await getVideoIdea({ sport: 'football', solo: false }, d);
    assert.ok(!client.prompts[0].includes('write something different'));
    assert.ok(client.prompts[1].includes('THE COUNTER THAT ENDS IT'));
});
