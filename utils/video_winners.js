'use strict';

// Recent winning #gymclassvr posts from the weekly copy of the GC Mobile - CC
// sheet, used to ground fresh video ideas. Only text metadata is used: Claude
// never sees creator names, handles or links.

const { getCurrentCcSheet } = require('./cc_sheet_source');
const { getSheetsClient, getCachedValues } = require('./sheets_cache');

const DAY_MS = 24 * 60 * 60 * 1000;
const POOL_TTL_MS = 6 * 60 * 60 * 1000;
const OEMBED_TIMEOUT_MS = 5000;
const MAX_TITLE_LOOKUPS = 60;
// A:I holds every column the parser needs on all three tabs.
const TAB_RANGE = 'A:I';
const WINDOW_DAYS = 14;
const MIN_QUALITY = 3;
const SHORTLIST_SIZE = 25;
const MIN_SPORT_MATCHES = 5;

const TABS = Object.freeze({
    TikTokPosts: 'tiktok',
    YouTubePosts: 'youtube',
    InstagramPosts: 'instagram',
});

const SPORT_KEYWORDS = Object.freeze({
    basketball: Object.freeze(['basketball', 'vrbasketball', 'hoop', 'hoops', 'dunk', 'nba', '3pt', 'buzzer']),
    boxing: Object.freeze(['boxing', 'vrboxing', 'ko', 'knockout', 'punch']),
    football: Object.freeze(['football', 'vrfootball', 'nfl', 'touchdown']),
    baseball: Object.freeze(['baseball', 'vrbaseball', 'homerun', 'mlb']),
    soccer: Object.freeze(['soccer', 'vrsoccer', 'fifa']),
    paintball: Object.freeze(['paintball', 'vrpaintball']),
    frisbee: Object.freeze(['frisbee', 'disc']),
});

const toNumber = (value) => Number(String(value || '').replace(/,/g, '')) || 0;

// Columns are found by header name so a reordered sheet still reads right and
// a renamed column fails loudly instead of feeding the wrong numbers.
function parsePostRows(tab, rows) {
    const platform = TABS[tab];
    if (!platform) throw new Error(`Unknown post tab: ${tab}`);
    const [header = [], ...data] = rows || [];
    const index = (name, required = true) => {
        const i = header.indexOf(name);
        if (i === -1 && required) throw new Error(`${tab}: missing column ${name}`);
        return i;
    };
    const cols = {
        date: index(`${platform}PostDate`),
        caption: index(`${platform}PostCaption`),
        duration: index(`${platform}PostDuration`, platform !== 'instagram'),
        views: index(`${platform}VideoViews`),
        quality: index('modelQualityScore'),
        url: index(`${platform}PostUrl`),
        author: index('gameUsername'),
    };
    return data
        .map((row) => ({
            platform,
            date: new Date(row[cols.date] || ''),
            caption: String(row[cols.caption] || ''),
            durationSec: cols.duration === -1 ? null : toNumber(row[cols.duration]) || null,
            views: toNumber(row[cols.views]),
            quality: toNumber(row[cols.quality]),
            url: String(row[cols.url] || ''),
            author: String(row[cols.author] || ''),
        }))
        .filter((p) => !Number.isNaN(p.date.getTime()));
}

const cleanCaption = (text) => String(text || '')
    .replace(/@\S+/g, ' ')
    .replace(/\b(?:creator\s+)?code\b[\s:]*\S+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const MIN_NAME_LENGTH = 3;
const alnum = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Captions often carry the poster's own name or tag (#ferdgc). Dom's rule 2 is
// never to name a creator, so every pool author's name is removed from every
// caption, along with any hashtag that contains one.
function scrubAuthors(pool) {
    const names = [...new Set(pool.map((p) => p.author.trim()))]
        .filter((name) => alnum(name).length >= MIN_NAME_LENGTH)
        .sort((a, b) => b.length - a.length);
    if (!names.length) return pool;
    const squashed = names.map(alnum);
    const namePattern = new RegExp(`(?<![a-z0-9])(?:${names.map(escapeRegExp).join('|')})(?![a-z0-9])`, 'gi');
    return pool.map((p) => ({
        ...p,
        caption: p.caption
            .replace(/#\w+/g, (tag) => (squashed.some((n) => alnum(tag).includes(n)) ? ' ' : tag))
            .replace(namePattern, ' ')
            .replace(/\s+/g, ' ')
            .trim(),
    }));
}

// "Recent" is measured from the newest post in the copy, not from today: the
// copy lags the live sheet by up to a week.
function recentPool(posts) {
    const newest = Math.max(...posts.map((p) => p.date.getTime()));
    const cutoff = newest - WINDOW_DAYS * DAY_MS;
    return posts
        .filter((p) => p.date.getTime() >= cutoff && p.quality >= MIN_QUALITY)
        .sort((a, b) => b.views - a.views);
}

const words = (text) => new Set(String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));

const matchesSport = (post, sport) => {
    const captionWords = words(post.caption);
    return SPORT_KEYWORDS[sport].some((k) => captionWords.has(k));
};

function pickWinners(pool, sport) {
    if (!sport || !SPORT_KEYWORDS[sport]) {
        return pool.slice(0, SHORTLIST_SIZE).map((p) => ({ ...p, matchesSport: true }));
    }
    const matched = pool.filter((p) => matchesSport(p, sport));
    if (matched.length >= MIN_SPORT_MATCHES) {
        return matched.slice(0, SHORTLIST_SIZE).map((p) => ({ ...p, matchesSport: true }));
    }
    const rest = pool.filter((p) => !matched.includes(p)).slice(0, SHORTLIST_SIZE - matched.length);
    return [
        ...matched.map((p) => ({ ...p, matchesSport: true })),
        ...rest.map((p) => ({ ...p, matchesSport: false })),
    ];
}

// YouTube rows rarely carry a caption, and YouTube holds the biggest winners,
// so their titles come from oEmbed (public, no key). Never throws.
async function fetchYoutubeTitle(url, fetchImpl = fetch) {
    try {
        const res = await fetchImpl(
            `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`,
            { signal: AbortSignal.timeout(OEMBED_TIMEOUT_MS) }
        );
        if (!res.ok) return '';
        const body = await res.json();
        return typeof body.title === 'string' ? body.title : '';
    } catch {
        return '';
    }
}

// Titles never change, so found ones are kept for the life of the process.
let titleCache = new Map();

async function fillYoutubeTitles(pool, fetchTitle = fetchYoutubeTitle) {
    const missing = pool
        .filter((p) => p.platform === 'youtube' && !p.caption.trim())
        .slice(0, MAX_TITLE_LOOKUPS)
        .map((p) => p.url)
        .filter((url) => !titleCache.has(url));
    const fetched = await Promise.all(missing.map(async (url) => [url, await fetchTitle(url)]));
    titleCache = new Map([...titleCache, ...fetched.filter(([, title]) => title)]);
    return pool.map((p) => (p.platform === 'youtube' && !p.caption.trim() && titleCache.has(p.url)
        ? { ...p, caption: titleCache.get(p.url) }
        : p));
}

let poolCache = { pool: null, loadedAt: 0 };

// Errors propagate: the caller falls back to Dom's library.
async function loadWinnerPool() {
    if (poolCache.pool && Date.now() - poolCache.loadedAt < POOL_TTL_MS) return poolCache.pool;
    const { spreadsheetId } = await getCurrentCcSheet();
    const sheets = await getSheetsClient();
    const ranges = Object.keys(TABS).map((tab) => `${tab}!${TAB_RANGE}`);
    const values = await getCachedValues({ sheets, spreadsheetId, ranges, ttlMs: POOL_TTL_MS });
    const posts = Object.keys(TABS).flatMap((tab) => parsePostRows(tab, values.get(`${tab}!${TAB_RANGE}`)));
    const filled = await fillYoutubeTitles(recentPool(posts));
    const cleaned = scrubAuthors(filled.map((p) => ({ ...p, caption: cleanCaption(p.caption) })));
    const pool = Object.freeze(cleaned.map((p) => Object.freeze(p)));
    poolCache = { pool, loadedAt: Date.now() };
    return pool;
}

module.exports = {
    SPORT_KEYWORDS,
    parsePostRows,
    cleanCaption,
    recentPool,
    pickWinners,
    fetchYoutubeTitle,
    fillYoutubeTitles,
    loadWinnerPool,
    scrubAuthors,
};
