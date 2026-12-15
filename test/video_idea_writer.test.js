'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { parseIdeas, splitDocHeader } = require('../utils/video_ideas');
const { buildPrompt, validateIdea, writeIdea, MODEL } = require('../utils/video_idea_writer');

const FRESH = fs.readFileSync(path.join(__dirname, 'fixtures', 'video_idea_fresh.md'), 'utf8');

const winner = (overrides) => ({
    platform: 'youtube', date: new Date('2026-12-06T00:00:00Z'), caption: 'Crazy boxing kid 1v1 #gymclassvr',
    durationSec: 13, views: 729343, quality: 5, url: 'https://x', author: 'FERD', matchesSport: true, ...overrides,
});
const WINNERS = [winner({}), winner({ caption: 'DIDNT STAND A CHANCE #boxing', author: 'VXLVO', views: 57246 })];

const replace = (from, to) => FRESH.replace(from, to);
const check = (text, opts = {}) => validateIdea(text, { solo: false, winners: WINNERS, ...opts });

test('splitDocHeader stops before the first sport section', () => {
    const header = splitDocHeader('# **LIB**\n\n## **HOW**\nrules\n# **BOXING**\n### **ENTRY: B-1 - X**\n');
    assert.ok(header.includes('HOW'));
    assert.ok(header.includes('rules'));
    assert.ok(!header.includes('BOXING'));
});

test('parseIdeas keeps the raw block', () => {
    const [entry] = parseIdeas(`\n${FRESH}`);
    assert.ok(entry.raw.startsWith('### **ENTRY: FRESH-BOXING'));
    assert.ok(entry.raw.includes('RULES:'));
});

test('buildPrompt includes rules, examples and winners but no names or urls', () => {
    const [example] = parseIdeas(`\n${FRESH}`);
    const prompt = buildPrompt({
        header: 'HARD RULES here',
        examples: [example],
        winners: WINNERS,
        sport: 'boxing',
        solo: false,
        avoidNames: ['THE OLD ONE'],
    });
    assert.ok(prompt.system.includes('HARD RULES here'));
    assert.ok(prompt.user.includes(example.raw));
    assert.ok(prompt.user.includes('Crazy boxing kid 1v1'));
    assert.ok(prompt.user.includes('729343'));
    assert.ok(prompt.user.includes('Sport: boxing'));
    assert.ok(prompt.user.includes('THE OLD ONE'));
    assert.match(prompt.user, /rage, ragebait, toxic, salty, glitch, glitched, exploit, bug, buggy/);
    assert.match(prompt.user, /not even to say what to avoid/);
    for (const text of [prompt.system, prompt.user]) {
        assert.ok(!text.includes('FERD'));
        assert.ok(!text.includes('VXLVO'));
        assert.ok(!text.includes('https://x'));
    }
});

test('buildPrompt asks for a solo entry when solo', () => {
    const prompt = buildPrompt({ header: 'h', examples: [], winners: WINNERS, sport: null, solo: true, avoidNames: [] });
    assert.ok(prompt.user.includes('Sport: any'));
    assert.ok(prompt.user.includes('Players: solo'));
    assert.ok(prompt.user.includes('SOLO: YES'));
});

test('validateIdea accepts the fixture, including its RULES line and "coverage"', () => {
    const result = check(FRESH);
    assert.strictEqual(result.ok, true, result.reason);
    assert.strictEqual(result.entry.id, 'FRESH-BOXING');
});

test('validateIdea rejects broken or rule-breaking entries', () => {
    const cases = [
        [`Here is your idea:\n\n${FRESH}`, /start/],
        [`${FRESH}\n${FRESH}`, /exactly one/],
        [replace('**CAPTURE.**', '**SETUP.**'), /CAPTURE/],
        [replace('he walked right into the counter', 'pure rage when it lands'), /rage/],
        [replace('he walked right into the counter', 'tag @ferd'), /handle/],
        [replace('he walked right into the counter', 'just like Ferd does it'), /creator/],
        [replace('he walked right into the counter', 'didnt stand a chance'), /copy/],
        [FRESH.split('\\#gymclassvr').join('\\#vr'), /gymclassvr/],
        [replace('KEYS: boxing, ko, counter\n', ''), /KEYS/],
    ];
    for (const [text, reason] of cases) {
        const result = check(text);
        assert.strictEqual(result.ok, false, `expected rejection for ${reason}`);
        assert.match(result.reason, reason);
    }
});

test('validateIdea rejects inflections of the banned words and promo codes', () => {
    for (const [line, reason] of [
        ['he was raging the whole round', /rag/],
        ['no glitches here', /glitch/],
        ['the ring got bugged', /bug/],
        ['zero toxicity', /toxic/],
        ['two exploits in one', /exploit/],
        ['use code VON in the shop', /code/],
    ]) {
        const result = check(replace('he walked right into the counter', line));
        assert.strictEqual(result.ok, false, line);
        assert.match(result.reason, reason);
    }
});

test('validateIdea checks each alt title for near copies', () => {
    const titled = replace('**TITLE.** one counter. that\'s it',
        '**TITLE.** one counter. \u00b7 alts: didnt stand a chance \u00b7 that is it');
    const result = check(titled);
    assert.strictEqual(result.ok, false);
    assert.match(result.reason, /TITLE/);
});

test('validateIdea rejects the excluded sport', () => {
    const solo = replace('SOLO: NO - needs one other player.', 'SOLO: YES');
    const result = check(solo, { solo: true, excludeSport: 'boxing' });
    assert.strictEqual(result.ok, false);
    assert.match(result.reason, /boxing/);
    const other = solo.replace('KEYS: boxing, ko, counter', 'KEYS: basketball, solo');
    assert.strictEqual(check(other, { solo: true, excludeSport: 'boxing' }).ok, true);
});

test('buildPrompt names the excluded sport', () => {
    const prompt = buildPrompt({
        header: 'h', examples: [], winners: WINNERS, sport: null, solo: true, avoidNames: [], excludeSport: 'boxing',
    });
    assert.match(prompt.user, /Do not write a boxing idea/);
});

test('validateIdea requires SOLO: YES when solo was asked for', () => {
    const result = check(FRESH, { solo: true });
    assert.strictEqual(result.ok, false);
    assert.match(result.reason, /solo/);
    assert.strictEqual(check(replace('SOLO: NO - needs one other player.', 'SOLO: YES'), { solo: true }).ok, true);
});

const fakeClient = (response) => {
    const calls = [];
    return {
        calls,
        beta: { messages: { create: async (params) => { calls.push(params); return response; } } },
    };
};

const PROMPT = { system: 'sys', user: 'usr' };

test('writeIdea sends the agreed settings and validates the reply', async () => {
    const client = fakeClient({
        stop_reason: 'end_turn',
        content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: FRESH }],
        usage: { input_tokens: 10, output_tokens: 20 },
    });
    const result = await writeIdea({ client, prompt: PROMPT, solo: false, winners: WINNERS });
    assert.strictEqual(result.ok, true, result.reason);
    assert.deepStrictEqual(result.usage, { input_tokens: 10, output_tokens: 20 });

    const [params] = client.calls;
    assert.strictEqual(params.model, MODEL);
    assert.strictEqual(MODEL, 'claude-opus-5-5');
    assert.strictEqual(params.max_tokens, 16000);
    assert.deepStrictEqual(params.thinking, { type: 'adaptive' });
    assert.deepStrictEqual(params.output_config, { effort: 'medium' });
    assert.deepStrictEqual(params.betas, ['server-side-fallback-2026-07-01']);
    assert.strictEqual(params.fallbacks, 'default');
    assert.deepStrictEqual(params.system, [{ type: 'text', text: 'sys', cache_control: { type: 'ephemeral' } }]);
    assert.deepStrictEqual(params.messages, [{ role: 'user', content: 'usr' }]);
});

test('writeIdea fails on refusal and max_tokens', async () => {
    for (const stop of ['refusal', 'max_tokens']) {
        const client = fakeClient({ stop_reason: stop, content: [{ type: 'text', text: FRESH }], usage: {} });
        const result = await writeIdea({ client, prompt: PROMPT, solo: false, winners: WINNERS });
        assert.strictEqual(result.ok, false);
        assert.match(result.reason, new RegExp(`stop_reason ${stop}`));
    }
});

test('writeIdea returns the rejected text so a test run can show it', async () => {
    const text = FRESH.replace('he walked right into the counter', 'pure rage when it lands');
    const client = fakeClient({ stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: {} });
    const result = await writeIdea({ client, prompt: PROMPT, solo: false, winners: WINNERS });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.text, text);
});
