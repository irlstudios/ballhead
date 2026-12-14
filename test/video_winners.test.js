'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const {
    parsePostRows, cleanCaption, recentPool, pickWinners,
} = require('../utils/video_winners');

const TIKTOK_HEADER = [
    'gameUsername', 'tiktokUnionId', 'tiktokLikeCount', 'tiktokPostUrl', 'tiktokPostDate',
    'tiktokPostCaption', 'tiktokPostDuration', 'tiktokVideoViews', 'modelQualityScore',
];
const INSTAGRAM_HEADER = [
    'gameUsername', 'instagramUsername', 'instagramLikeCount', 'instagramPostUrl', 'instagramPostDate',
    'instagramPostCaption', 'instagramVideoViews', 'modelQualityScore',
];

const tiktokRow = ({ author = 'someone', url = 'https://t/1', date, caption, duration = '13', views, quality = '3' }) =>
    [author, 'uid', '10', url, date, caption, duration, views, quality];

const post = (overrides) => ({
    platform: 'tiktok', date: new Date('2026-12-06T00:00:00Z'), caption: '', durationSec: 13,
    views: 100, quality: 3, url: 'https://t/x', author: 'a', ...overrides,
});

test('parsePostRows reads columns by header name', () => {
    const shuffled = [...TIKTOK_HEADER].reverse();
    const row = tiktokRow({ date: '2026-12-06T23:56:26.000Z', caption: 'one punch', views: '1,409', author: 'FERD' });
    const values = Object.fromEntries(TIKTOK_HEADER.map((h, i) => [h, row[i]]));
    const [p] = parsePostRows('TikTokPosts', [shuffled, shuffled.map((h) => values[h])]);
    assert.strictEqual(p.platform, 'tiktok');
    assert.strictEqual(p.views, 1409);
    assert.strictEqual(p.caption, 'one punch');
    assert.strictEqual(p.durationSec, 13);
    assert.strictEqual(p.quality, 3);
    assert.strictEqual(p.author, 'FERD');
    assert.strictEqual(p.url, 'https://t/1');
    assert.strictEqual(p.date.toISOString(), '2026-12-06T23:56:26.000Z');
});

test('parsePostRows handles Instagram without a duration column', () => {
    const [p] = parsePostRows('InstagramPosts', [
        INSTAGRAM_HEADER,
        ['zay', 'zayonvrbtw', '41', 'https://i/1', '2026-12-06T23:48:46.000Z', '#gymclassvr #hoop', '1180', '3'],
    ]);
    assert.strictEqual(p.platform, 'instagram');
    assert.strictEqual(p.durationSec, null);
    assert.strictEqual(p.views, 1180);
});

test('parsePostRows drops rows with an unparseable date', () => {
    const rows = parsePostRows('TikTokPosts', [TIKTOK_HEADER, tiktokRow({ date: '', caption: 'x', views: '5' })]);
    assert.strictEqual(rows.length, 0);
});

test('parsePostRows throws on a missing column', () => {
    const header = TIKTOK_HEADER.filter((h) => h !== 'tiktokVideoViews');
    assert.throws(() => parsePostRows('TikTokPosts', [header]), /missing column tiktokVideoViews/);
});

test('cleanCaption strips handles and promo codes', () => {
    assert.strictEqual(cleanCaption('Use Code VON at @GC @Imdominusg #gymclassvr'), 'Use at #gymclassvr');
    assert.strictEqual(cleanCaption(''), '');
});

test('recentPool keeps 14 days from the newest post and quality 3+', () => {
    const pool = recentPool([
        post({ url: 'newest', date: new Date('2026-12-06T12:00:00Z'), views: 10 }),
        post({ url: 'old', date: new Date('2026-11-21T12:00:00Z'), views: 999 }),
        post({ url: 'edge', date: new Date('2026-11-23T12:00:00Z'), views: 50 }),
        post({ url: 'low', date: new Date('2026-12-05T12:00:00Z'), views: 500, quality: 2 }),
    ]);
    assert.deepStrictEqual(pool.map((p) => p.url), ['edge', 'newest']);
});

test('pickWinners filters by sport and tops up', () => {
    const pool = [
        post({ url: 'b1', caption: 'one punch #vrboxing', views: 900 }),
        post({ url: 'b2', caption: 'BOXING ko', views: 800 }),
        ...Array.from({ length: 30 }, (_, i) => post({ url: `o${i}`, caption: 'hoop dunk', views: 1000 - i })),
    ].sort((a, b) => b.views - a.views);
    const winners = pickWinners(pool, 'boxing');
    assert.strictEqual(winners.length, 25);
    assert.deepStrictEqual(winners.slice(0, 2).map((w) => [w.url, w.matchesSport]), [['b1', true], ['b2', true]]);
    assert.ok(winners.slice(2).every((w) => w.matchesSport === false));

    const all = pickWinners(pool, null);
    assert.strictEqual(all.length, 25);
    assert.ok(all.every((w) => w.matchesSport));
});

test('pickWinners matches whole words', () => {
    const pool = [
        post({ url: 'cov', caption: 'coverage drill' }),
        post({ url: 'box', caption: '#vrboxing ko' }),
    ];
    assert.deepStrictEqual(pickWinners(pool, 'boxing').filter((w) => w.matchesSport).map((w) => w.url), ['box']);
    assert.deepStrictEqual(pickWinners(pool, 'football').filter((w) => w.matchesSport).map((w) => w.url), []);
});
