'use strict';

const { parseIdeas, renderEntry } = require('./video_ideas');

// Asks Claude for one fresh entry in the format of Dom's Video Idea Library,
// grounded in this week's winning posts, then checks it against the doc's
// hard rules before anything is posted. The caller supplies the client, so
// this module never needs credentials.

const MODEL = 'claude-opus-5-5';
const MAX_TOKENS = 16000;
const MAX_RENDERED_CHARS = 3800;
const MAX_LINE_OVERLAP = 0.8;
const MIN_AUTHOR_LENGTH = 3;

const REQUIRED_LINES = Object.freeze(['KEYS', 'PRIORITY', 'SOLO']);
const REQUIRED_SECTIONS = Object.freeze([
    ['THE VIDEO', '**THE VIDEO.**'],
    ['TITLE', '**TITLE.**'],
    ['SHOT LIST', '**SHOT LIST'],
    ['CAPTURE', '**CAPTURE.**'],
    ['CAPTION', '**CAPTION.**'],
    ['TAGS', '**TAGS.**'],
]);
// Hard rules 1 and 8: no hostile framing of the other player, and never
// pitch the game as broken.
const BANNED_WORDS = Object.freeze(['rage', 'ragebait', 'toxic', 'salty', 'glitch', 'glitched', 'exploit', 'bug', 'buggy']);
// Every form the hard rules mean: raging, glitches, bugged, toxicity...
const BANNED_PATTERN = /\b(rag(?:e|es|ed|ing)|ragebait|toxic\w*|salty|glitch\w*|exploit\w*|bug(?:s|gy|ged)?)\b/i;
// Promo codes belong to creators (anti-goal: never leak one).
const PROMO_PATTERN = /\bcode\b/i;
const TITLE_SEPARATOR = /\u00b7/;

const INSTRUCTIONS = [
    'You write new entries for the Gym Class VR Video Idea Library below.',
    'Every entry you write follows the library\'s hard rules and its exact entry format.',
    'You output exactly one entry and nothing else.',
].join(' ');

const day = (date) => date.toISOString().slice(0, 10);

const winnerLine = (w) => [
    w.platform,
    w.views,
    w.durationSec ? `${w.durationSec}s` : '?s',
    w.quality,
    day(w.date),
    w.caption || '(no caption)',
    w.matchesSport ? 'sport match' : 'overall top',
].join(' | ');

// Creator names (author) and links (url) never go into the prompt.
function buildPrompt({ header, examples, winners, sport, solo, avoidNames, excludeSport = null }) {
    const id = `FRESH-${(sport || 'any').toUpperCase()}`;
    const exclude = excludeSport
        ? [`- Do not write a ${excludeSport} idea: that mode needs a second player. Pick a sport or mode that can be shot alone.`]
        : [];
    const avoid = avoidNames.length
        ? [`- Already given recently, write something different from: ${avoidNames.join('; ')}.`]
        : [];
    const user = [
        `Sport: ${sport || 'any'}`,
        `Players: ${solo ? 'solo' : 'with friends'}`,
        '',
        'Write ONE new entry for this request.',
        `- Start with "### **ENTRY: ${id} - <NAME IN CAPS>**" and keep every line and section the examples use, in the same order, ending with the RULES: line.`,
        '- Ground it in what is winning right now (list below): build from what several of those posts have in common (format, length, hook, sport). Never adapt one specific post and never copy a caption or title.',
        '- It must be a new idea, not a rewrite of an example.',
        `- Outside the RULES: line, never use these words or any form of them anywhere in the entry, not even to say what to avoid: ${BANNED_WORDS.join(', ')}. Never mention a promo code.`,
        ...exclude,
        ...avoid,
        solo
            ? '- Solo: it is shot entirely alone, with no second player anywhere, and its SOLO line is "SOLO: YES".'
            : '- With friends: say in the SOLO line how many players it needs.',
        '- Output the entry only: no preamble, no code fence, nothing after the RULES: line.',
        '',
        'Example entries from the library:',
        '',
        ...examples.map((e) => e.raw),
        '',
        'Top #gymclassvr posts from the last two weeks (platform | views | length | quality 1-5 | date | caption | match):',
        ...winners.map(winnerLine),
    ].join('\n');
    return { system: `${INSTRUCTIONS}\n\n${header}`, user };
}

const wordList = (text) => String(text || '').toLowerCase().match(/[a-z0-9]+/g) || [];

const overlap = (line, caption) => {
    const ideaWords = wordList(line);
    if (!ideaWords.length) return 0;
    const captionWords = new Set(wordList(caption));
    return ideaWords.filter((w) => captionWords.has(w)).length / ideaWords.length;
};

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const namesCreator = (rendered, winners) => winners
    .map((w) => w.author.trim())
    .filter((name) => name.length >= MIN_AUTHOR_LENGTH)
    .some((name) => new RegExp(`(?<![a-z0-9])${escapeRegExp(name)}(?![a-z0-9])`, 'i').test(rendered));

const fail = (reason) => ({ ok: false, reason });

// Alt titles share one line ("a \u00b7 alts: b \u00b7 c"); each is checked on its own.
const ideaLines = (kind, line) => (kind === 'TITLE'
    ? line.split(TITLE_SEPARATOR).map((part) => part.replace(/^\s*alts:\s*/i, ''))
    : [line]);

function validateIdea(text, { solo, winners, excludeSport = null }) {
    const trimmed = String(text || '').trim();
    if (!trimmed.startsWith('### **ENTRY: ')) return fail('does not start with an entry heading');
    const entries = parseIdeas(`\n${trimmed}`);
    if (entries.length !== 1) return fail(`expected exactly one entry, got ${entries.length}`);
    const [entry] = entries;

    const missingLine = REQUIRED_LINES.find((name) => !new RegExp(`^${name}:`, 'm').test(entry.raw));
    if (missingLine) return fail(`missing ${missingLine} line`);
    const missingSection = REQUIRED_SECTIONS.find(([, marker]) => !entry.raw.includes(marker));
    if (missingSection) return fail(`missing section ${missingSection[0]}`);
    if (solo && !entry.solo) return fail('solo requested but SOLO is not YES');
    if (excludeSport && entry.keys.some((k) => k.includes(excludeSport))) {
        return fail(`uses the excluded sport ${excludeSport}`);
    }

    const rendered = renderEntry(entry);
    if (!/#gymclassvr/i.test(rendered)) return fail('missing #gymclassvr');
    const banned = rendered.match(BANNED_PATTERN);
    if (banned) return fail(`banned word: ${banned[1].toLowerCase()}`);
    if (PROMO_PATTERN.test(rendered)) return fail('mentions a promo code');
    if (/@\w/.test(rendered)) return fail('contains an @handle');
    if (namesCreator(rendered, winners)) return fail('names a creator');

    const copied = [...rendered.matchAll(/^\*\*(TITLE|CAPTION)\.\*\*\s*(.*)$/gm)]
        .find(([, kind, line]) => ideaLines(kind, line)
            .some((part) => winners.some((w) => overlap(part, w.caption) > MAX_LINE_OVERLAP)));
    if (copied) return fail(`${copied[1]} is a near copy of a winning post`);
    if (rendered.length > MAX_RENDERED_CHARS) return fail(`too long (${rendered.length} chars)`);
    return { ok: true, entry };
}

async function writeIdea({ client, prompt, solo, winners, excludeSport = null }) {
    const response = await client.beta.messages.create({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: [{ type: 'text', text: prompt.system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: prompt.user }],
    });
    if (response.stop_reason !== 'end_turn') {
        return { ...fail(`stop_reason ${response.stop_reason}`), usage: response.usage };
    }
    const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    // text is returned for local test runs only; callers never log it.
    return { ...validateIdea(text, { solo, winners, excludeSport }), usage: response.usage, text };
}

module.exports = { MODEL, buildPrompt, validateIdea, writeIdea };
