'use strict';

const Anthropic = require('@anthropic-ai/sdk');
const { loadIdeas, getLibraryIdea, pickPool, renderEntry } = require('./video_ideas');
const { loadWinnerPool, pickWinners } = require('./video_winners');
const { buildPrompt, writeIdea } = require('./video_idea_writer');
const logger = require('./logger');

// /cc video-idea: a fresh idea from Claude, grounded in this week's winning
// posts, or Dom's library entry whenever any part of that fails.

const FRESH_LABEL = 'Fresh idea, built from this week\'s top #gymclassvr videos.';
const LIBRARY_LABEL = 'From Dom\'s video idea library.';
const MIN_POOL_POSTS = 5;
const EXAMPLE_COUNT = 6;
const AVOID_COUNT = 10;
const CLAUDE_TIMEOUT_MS = 90 * 1000;
// Bounds the whole generation (sheet reads, title lookups, Claude and its
// retries, including a long rate-limit wait) well inside Discord's 15-minute
// interaction window, so the library answer still gets posted.
const DEADLINE_MS = 4 * 60 * 1000;

let client = null;
const getClient = () => {
    if (!process.env.ANTHROPIC_API_KEY) return null;
    if (!client) client = new Anthropic({ timeout: CLAUDE_TIMEOUT_MS, maxRetries: 1 });
    return client;
};

const defaultDeps = Object.freeze({ loadIdeas, loadWinnerPool, getClient, getLibraryIdea, deadlineMs: DEADLINE_MS });

const withDeadline = (promise, ms) => {
    let timer;
    const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no fresh idea within ${ms}ms`)), ms);
    });
    return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
};

// ponytail: in memory, resets on restart; persist only if repeats show up.
let recentNames = {};

const keyOf = ({ sport, solo }) => `${sport || 'any'}:${solo ? 'solo' : 'group'}`;

async function writeFresh(request, deps) {
    const claude = deps.getClient();
    if (!claude) throw new Error('ANTHROPIC_API_KEY is not set');
    const { entries, header } = await deps.loadIdeas();
    // pickPool applies the doc's routing rules, including the "no solo idea
    // for <sport> yet" note; with that note the fresh idea is sport-free.
    const { pool: examples, note } = pickPool(entries, request);
    const sport = note ? null : request.sport;
    // With the note, the requested sport has no solo mode: keep it out.
    const excludeSport = note ? request.sport : null;
    const posts = await deps.loadWinnerPool();
    if (posts.length < MIN_POOL_POSTS) throw new Error(`only ${posts.length} recent posts`);
    const winners = pickWinners(posts, sport);
    const prompt = buildPrompt({
        header,
        examples: examples.slice(0, EXAMPLE_COUNT),
        winners,
        sport,
        solo: request.solo,
        avoidNames: recentNames[keyOf(request)] || [],
        excludeSport,
    });
    const result = await writeIdea({ client: claude, prompt, solo: request.solo, winners, excludeSport });
    if (!result.ok) {
        const error = new Error(result.reason);
        error.usage = result.usage;
        throw error;
    }
    return { entry: result.entry, note, usage: result.usage };
}

const logOutcome = (request, outcome, reason, usage = {}) => logger.info(
    `[video-idea] sport=${request.sport || 'any'} solo=${request.solo} result=${outcome}`
    + `${reason ? ` reason="${reason}"` : ''}`
    + ` in=${usage.input_tokens ?? '-'} out=${usage.output_tokens ?? '-'} cache_read=${usage.cache_read_input_tokens ?? '-'}`
);

async function getVideoIdea(request, deps = defaultDeps) {
    try {
        const { entry, note, usage } = await withDeadline(writeFresh(request, deps), deps.deadlineMs ?? DEADLINE_MS);
        const key = keyOf(request);
        recentNames = { ...recentNames, [key]: [...(recentNames[key] || []), entry.name].slice(-AVOID_COUNT) };
        logOutcome(request, 'fresh', null, usage);
        return { label: FRESH_LABEL, note, text: renderEntry(entry) };
    } catch (error) {
        logOutcome(request, 'library', error.message, error.usage);
        const idea = await deps.getLibraryIdea(request);
        return idea ? { label: LIBRARY_LABEL, ...idea } : null;
    }
}

module.exports = { FRESH_LABEL, LIBRARY_LABEL, getVideoIdea };
