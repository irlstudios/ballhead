'use strict';

const { VIDEO_IDEAS_DOC_ID } = require('../config/constants');
const logger = require('./logger');

// Dom's "Video Idea Library" Google Doc, read through its public markdown
// export. Every idea is a "### **ENTRY: <ID> <dash> <NAME>**" block with KEYS,
// PRIORITY and SOLO lines, and the doc carries its own routing rules, which
// pickPool follows.

const CACHE_MS = 30 * 60 * 1000;
const FETCH_TIMEOUT_MS = 30 * 1000;
const FALLBACK_ID = 'FALLBACK-ANY-01';
const PRIORITY_RANK = Object.freeze({ HIGH: 0, MEDIUM: 1, LOW: 2 });

const field = (block, name) => (block.match(new RegExp(`^${name}:\\s*(.*)$`, 'm')) || [])[1] || '';

const parseEntry = (block) => {
    const [heading, ...rest] = block.split('\n');
    const [, id = '', name = ''] = heading.match(/^([^\s*]+)\s+\S+\s+(.*?)\**\s*$/) || [];
    return Object.freeze({
        id,
        name,
        keys: Object.freeze(field(block, 'KEYS').split(',').map((k) => k.trim().toLowerCase()).filter(Boolean)),
        priority: (field(block, 'PRIORITY').match(/HIGH|MEDIUM|LOW/) || ['LOW'])[0],
        solo: /^YES\b/.test(field(block, 'SOLO')),
        body: rest.join('\n'),
        // The entry as written in the doc, minus any section heading after it:
        // used as a format example when asking Claude for a fresh entry.
        raw: `### **ENTRY: ${block.split(/\n#{1,2} /)[0].trimEnd()}`,
    });
};

// The doc's preamble (how it is built, hard rules, numbers): everything before
// the first sport section, which is the second top-level "# " heading.
const splitDocHeader = (markdown) => {
    const lines = markdown.split('\n');
    const sections = lines.map((line, i) => (line.startsWith('# ') ? i : -1)).filter((i) => i !== -1);
    return (sections.length > 1 ? lines.slice(0, sections[1]) : lines).join('\n').trim();
};

const parseIdeas = (markdown) => markdown
    .split('\n### **ENTRY: ')
    .slice(1)
    .map(parseEntry)
    .filter((e) => e.id);

const unescape = (line) => line.replace(/\\([#*\-._~>|()[\]!+`])/g, '$1');

const tableRowToBullet = (line) => {
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    if (cells.every((c) => c === '' || /^:?-+:?$/.test(c))) return null;
    return `- ${cells.join(' | ')}`;
};

// Drops the shared RULES footer (the doc says to leave it out when posting)
// and anything after it, such as the next section's heading.
const renderEntry = (entry) => {
    const body = entry.body.split(/^RULES:/m)[0].split(/^#{1,2} /m)[0];
    const lines = body
        .split('\n')
        .filter((line) => !/^(KEYS|PRIORITY|SOLO):/.test(line))
        .map((line) => (line.trim().startsWith('|') ? tableRowToBullet(line) : line))
        .filter((line) => line !== null)
        .map(unescape);
    return [`## ${unescape(entry.name)}`, ...lines].join('\n').replace(/\n{3,}/g, '\n\n').trim();
};

const byPriority = (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];

// The doc's rules: a named sport serves entries whose KEYS contain it, no
// sport serves PRIORITY: HIGH, solo serves only SOLO: YES (and says so when
// the sport has none), and nothing matching serves FALLBACK-ANY-01.
const pickPool = (entries, { sport, solo }) => {
    const matched = sport
        ? entries.filter((e) => e.keys.some((k) => k.includes(sport))).sort(byPriority)
        : entries.filter((e) => e.priority === 'HIGH');

    if (solo) {
        const soloMatched = matched.filter((e) => e.solo);
        if (soloMatched.length) return { pool: soloMatched, note: null };
        return {
            pool: entries.filter((e) => e.solo),
            note: sport ? `No solo idea for ${sport} yet, here's one you can shoot alone:` : null,
        };
    }
    if (matched.length) return { pool: matched, note: null };
    return { pool: entries.filter((e) => e.id === FALLBACK_ID), note: null };
};

// ponytail: counters live in memory and reset on restart; move to the DB
// only if creators report repeats.
const nextIdea = (entries, request, counters) => {
    const { pool, note } = pickPool(entries, request);
    if (!pool.length) return { entry: null, note, counters };
    const key = `${request.sport || 'any'}:${request.solo ? 'solo' : 'group'}`;
    const count = counters[key] || 0;
    return { entry: pool[count % pool.length], note, counters: { ...counters, [key]: count + 1 } };
};

const exportUrl = () => `https://docs.google.com/document/d/${VIDEO_IDEAS_DOC_ID}/export?format=md`;

let cache = { entries: [], header: '', fetchedAt: 0 };
let refreshing = null;
let counters = {};

// Serves the last good copy when a refresh fails or parses to nothing, so an
// edit that breaks the format never empties the command. On failure the
// cache window restarts, so a broken doc is retried every 30 min, not per call.
const refresh = async () => {
    try {
        const res = await fetch(exportUrl(), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const markdown = await res.text();
        const entries = parseIdeas(markdown);
        if (!entries.length) throw new Error('doc parsed to 0 entries');
        cache = { entries, header: splitDocHeader(markdown), fetchedAt: Date.now() };
    } catch (error) {
        logger.error('[video-ideas] doc refresh failed, serving cached copy:', error.message);
        if (cache.entries.length) cache = { ...cache, fetchedAt: Date.now() };
    } finally {
        refreshing = null;
    }
};

// Google renders the export on demand (about 15s), so only a cold start waits
// for it; once cached, a stale copy is served while it refreshes behind.
const loadIdeas = async () => {
    const stale = Date.now() - cache.fetchedAt >= CACHE_MS;
    if (stale && !refreshing) refreshing = refresh();
    if (!cache.entries.length) await refreshing;
    return { entries: cache.entries, header: cache.header };
};

const getLibraryIdea = async (request) => {
    const { entries } = await loadIdeas();
    const result = nextIdea(entries, request, counters);
    counters = result.counters;
    return result.entry ? { text: renderEntry(result.entry), note: result.note } : null;
};

module.exports = { parseIdeas, splitDocHeader, pickPool, renderEntry, nextIdea, loadIdeas, getLibraryIdea };
