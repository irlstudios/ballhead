'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { groupCommandsByDomain } = require('../utils/command_domains');
const {
    parseMessageLink,
    fileExtension,
    isImageAttachment,
    toFilePayloads,
    toPreviewPayloads,
    parseAttachmentUrl,
    resolveFilesInput,
    extractGalleryPayloads,
    desiredTags,
    isImageBuffer,
    downloadPreviews,
} = require('../utils/cdt_designs');
const {
    CDT_FORUM_TAGS,
    CDT_POPULAR_TAG_ID,
    CDT_MOST_DOWNLOADED_TAG_ID,
    CDT_POPULAR_THRESHOLD,
} = require('../config/constants');

const { dedupeNames, designPrefix, sanitizeName } = require('../utils/cdt_storage');
const approveCommand = require('../commands/cdt/cdt_approve');
const updateCommand = require('../commands/cdt/cdt_update');
const removeCommand = require('../commands/cdt/cdt_remove');
const statsCommand = require('../commands/cdt/cdt_stats');

test('parseMessageLink extracts guild, channel, and message ids', () => {
    const link = 'https://discord.com/channels/111/222/333';
    assert.deepStrictEqual(parseMessageLink(link), { guildId: '111', channelId: '222', messageId: '333' });
    assert.deepStrictEqual(parseMessageLink('  https://discordapp.com/channels/1/2/3  '), { guildId: '1', channelId: '2', messageId: '3' });
    assert.strictEqual(parseMessageLink('https://discord.com/channels/111/222'), null);
    assert.strictEqual(parseMessageLink('not a link'), null);
    assert.strictEqual(parseMessageLink(''), null);
    assert.strictEqual(parseMessageLink(undefined), null);
});

test('fileExtension falls back to png and lowercases', () => {
    assert.strictEqual(fileExtension('court.JSON'), 'json');
    assert.strictEqual(fileExtension('preview.PNG'), 'png');
    assert.strictEqual(fileExtension('noextension'), 'png');
    assert.strictEqual(fileExtension(''), 'png');
});

test('isImageAttachment uses content type first, extension as fallback', () => {
    assert.ok(isImageAttachment({ contentType: 'image/png', name: 'a.bin' }));
    assert.ok(isImageAttachment({ contentType: null, name: 'shot.jpeg' }));
    assert.ok(!isImageAttachment({ contentType: 'application/json', name: 'court.json' }));
    assert.ok(!isImageAttachment({ contentType: null, name: 'court.json' }));
});

const mockMessage = (attachments) => ({
    attachments: new Map(attachments.map((a, i) => [String(i), a])),
});

test('toPreviewPayloads keeps only images and renames them deterministically', () => {
    const message = mockMessage([
        { contentType: 'image/png', name: 'front view.png', url: 'https://cdn/1' },
        { contentType: 'application/json', name: 'court.json', url: 'https://cdn/2' },
        { contentType: 'image/jpeg', name: 'side.jpg', url: 'https://cdn/3' },
    ]);
    const previews = toPreviewPayloads(message);
    assert.deepStrictEqual(previews, [
        { attachment: 'https://cdn/1', name: 'preview-1.png' },
        { attachment: 'https://cdn/3', name: 'preview-2.jpg' },
    ]);
});

test('toFilePayloads serves every attachment with its original name', () => {
    const message = mockMessage([
        { contentType: 'image/png', name: 'front.png', url: 'https://cdn/1' },
        { contentType: 'application/json', name: 'court.json', url: 'https://cdn/2' },
    ]);
    assert.deepStrictEqual(toFilePayloads(message), [
        { attachment: 'https://cdn/1', name: 'front.png' },
        { attachment: 'https://cdn/2', name: 'court.json' },
    ]);
});

test('designPrefix versions each design\'s files under its own S3 prefix', () => {
    assert.strictEqual(designPrefix(7, 1), 'cdt-designs/7/v1/');
    assert.strictEqual(designPrefix(7, 2), 'cdt-designs/7/v2/');
});

test('dedupeNames suffixes duplicate file names so S3 keys never collide', () => {
    assert.deepStrictEqual(
        dedupeNames(['court.json', 'court.json', 'court.json', 'readme']),
        ['court.json', 'court-2.json', 'court-3.json', 'readme']
    );
    assert.deepStrictEqual(dedupeNames(['a.png', 'b.png']), ['a.png', 'b.png']);
    assert.deepStrictEqual(
        dedupeNames(['court.json', 'court.json', 'court-2.json']),
        ['court.json', 'court-2.json', 'court-2-2.json']
    );
});

test('parseAttachmentUrl normalizes media links to original-file CDN links', () => {
    const pasted = 'https://media.discordapp.net/attachments/111/222/Program_Court_3.png?ex=6a84de68&is=6a838ce8&hm=cc85bd&=&format=webp&quality=lossless&width=1536&height=1536';
    const parsed = parseAttachmentUrl(pasted);
    assert.strictEqual(parsed.channelId, '111');
    assert.strictEqual(parsed.attachmentId, '222');
    assert.strictEqual(parsed.name, 'Program_Court_3.png');
    const url = new URL(parsed.url);
    assert.strictEqual(url.hostname, 'cdn.discordapp.com');
    assert.strictEqual(url.searchParams.get('hm'), 'cc85bd');
    assert.strictEqual(url.searchParams.get('format'), null, 'conversion params must be stripped');
    assert.strictEqual(parseAttachmentUrl('https://discord.com/channels/1/2/3'), null);
    assert.strictEqual(parseAttachmentUrl('https://evil.example/attachments/1/2/x.png'), null);
    assert.strictEqual(parseAttachmentUrl('not a url'), null);
});

test('resolveFilesInput accepts multiple attachment links and reports their ids', async () => {
    const result = await resolveFilesInput(null,
        'https://cdn.discordapp.com/attachments/111/222/court.png?ex=1&is=2&hm=3 ' +
        'https://media.discordapp.net/attachments/111/333/ring.png?format=webp'
    );
    assert.strictEqual(result.error, undefined);
    assert.deepStrictEqual(result.files.map((f) => f.name), ['court.png', 'ring.png']);
    assert.deepStrictEqual([...result.attachmentIds].sort(), ['222', '333']);
    const rejected = await resolveFilesInput(null, 'https://cdn.discordapp.com/attachments/1/2/a.png junk');
    assert.ok(rejected.error, 'mixed valid and invalid tokens must be rejected');
});

test('extractGalleryPayloads recovers previews from a fetched CV2 component tree', () => {
    // Shape of a fetched forum post: container holding text, gallery, buttons.
    // Fetched messages expose gallery uploads here, never in attachments.
    const components = [{
        type: 17,
        components: [
            { type: 10, content: 'text' },
            { type: 12, items: [
                { media: { url: 'https://cdn.discordapp.com/attachments/1/2/preview-1.png?ex=a&is=b&hm=c' } },
                { media: { url: 'https://media.discordapp.net/attachments/1/3/preview-2.jpg?format=webp' } },
            ] },
            { type: 1, components: [{ type: 2, custom_id: 'cdtDownload_1' }] },
        ],
    }];
    const previews = extractGalleryPayloads(components);
    assert.deepStrictEqual(previews.map((p) => p.name), ['preview-1.png', 'preview-2.jpg']);
    assert.ok(previews.every((p) => p.attachment.startsWith('https://cdn.discordapp.com/attachments/')));
    assert.deepStrictEqual(extractGalleryPayloads([]), []);
    assert.deepStrictEqual(extractGalleryPayloads(undefined), []);
});

test('toPreviewPayloads excludes attachments used as design files', () => {
    const message = {
        attachments: new Map([
            ['1', { id: '1', contentType: 'image/png', name: 'ingame.png', url: 'https://cdn/1' }],
            ['2', { id: '2', contentType: 'image/png', name: 'court-file.png', url: 'https://cdn/2' }],
        ]),
    };
    const previews = toPreviewPayloads(message, new Set(['2']));
    assert.deepStrictEqual(previews, [{ attachment: 'https://cdn/1', name: 'preview-1.png' }]);
});

test('sanitizeName keeps attachment references and S3 keys valid', () => {
    assert.strictEqual(sanitizeName('my court file.json'), 'my_court_file.json');
    assert.strictEqual(sanitizeName('court(v2)!.png'), 'court_v2__.png');
    assert.strictEqual(sanitizeName('plain-name_ok.json'), 'plain-name_ok.json');
    assert.strictEqual(sanitizeName(''), 'file');
    assert.strictEqual(sanitizeName('...'), 'file');
});

test('the four lead commands fold into a single /cdt domain command', () => {
    const grouped = groupCommandsByDomain([approveCommand, updateCommand, removeCommand, statsCommand]);
    assert.deepStrictEqual([...grouped.keys()], ['cdt']);
    const json = grouped.get('cdt').data.toJSON();
    assert.deepStrictEqual(
        json.options.map((o) => o.name).sort(),
        ['approve', 'remove', 'stats', 'update']
    );
    assert.ok(json.options.every((o) => o.type === 1), 'each command must fold to a subcommand');
});

test('approve categories match the forum content tags exactly', () => {
    const json = approveCommand.data.toJSON();
    const category = json.options.find((o) => o.name === 'category');
    assert.deepStrictEqual(
        category.choices.map((c) => c.value),
        Object.keys(CDT_FORUM_TAGS)
    );
    for (const tagId of Object.values(CDT_FORUM_TAGS)) {
        assert.match(tagId, /^\d{17,20}$/, 'tag ids must be snowflakes');
    }
});

test('desiredTags manages only Popular and Most Downloaded', () => {
    const category = '1538410400922738688';
    const manual = '999';
    // Below threshold, not top: stat tags stripped, others kept.
    assert.deepStrictEqual(
        desiredTags([category, manual, CDT_POPULAR_TAG_ID, CDT_MOST_DOWNLOADED_TAG_ID], 3, false),
        [category, manual]
    );
    // At threshold and top design: both stat tags applied once.
    assert.deepStrictEqual(
        desiredTags([category, CDT_POPULAR_TAG_ID], CDT_POPULAR_THRESHOLD, true),
        [category, CDT_POPULAR_TAG_ID, CDT_MOST_DOWNLOADED_TAG_ID]
    );
    // Never exceeds Discord's 5-tag cap.
    assert.strictEqual(desiredTags(['1', '2', '3', '4', '5'], 100, true).length, 5);
});

test('approve requires separate submission and files links', () => {
    const json = approveCommand.data.toJSON();
    const files = json.options.find((o) => o.name === 'files');
    assert.ok(files.required, 'files link must be required so deliverables never leak into previews');
    const required = json.options.map((o) => Boolean(o.required));
    const firstOptional = required.indexOf(false);
    assert.ok(
        firstOptional === -1 || required.slice(firstOptional).every((r) => !r),
        'Discord rejects required options after optional ones'
    );
});

test('update and remove use autocomplete on the design option', () => {
    for (const command of [updateCommand, removeCommand]) {
        const json = command.data.toJSON();
        const design = json.options.find((o) => o.name === 'design');
        assert.ok(design.autocomplete, `${json.name} design option must autocomplete`);
        assert.strictEqual(typeof command.autocomplete, 'function');
    }
});

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const EXPIRED_TEXT = Buffer.from('This content is no longer available.');

test('isImageBuffer accepts png, jpeg, gif and webp bytes and rejects text', () => {
    assert.strictEqual(isImageBuffer(PNG_BYTES), true);
    assert.strictEqual(isImageBuffer(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), true);
    assert.strictEqual(isImageBuffer(Buffer.from('GIF89a')), true);
    assert.strictEqual(isImageBuffer(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), true);
    assert.strictEqual(isImageBuffer(EXPIRED_TEXT), false);
    assert.strictEqual(isImageBuffer(Buffer.alloc(0)), false);
});

const fakeResponse = (bytes, status) => ({
    ok: status >= 200 && status < 300,
    status,
    arrayBuffer: async () => bytes,
});

const withFetch = async (handler, fn) => {
    const original = global.fetch;
    global.fetch = handler;
    try {
        await fn();
    } finally {
        global.fetch = original;
    }
};

test('downloadPreviews returns image bytes ready to upload', async () => {
    await withFetch(async () => fakeResponse(PNG_BYTES, 200), async () => {
        const result = await downloadPreviews([{ attachment: 'https://cdn.discordapp.com/a.png', name: 'preview-1.png' }]);
        assert.deepStrictEqual(result, [{ attachment: PNG_BYTES, name: 'preview-1.png' }]);
    });
});

test('downloadPreviews rejects an expired link that serves error text', async () => {
    await withFetch(async () => fakeResponse(EXPIRED_TEXT, 200), async () => {
        await assert.rejects(
            downloadPreviews([{ attachment: 'https://cdn.discordapp.com/a.png', name: 'preview-1.png' }]),
            /preview-1\.png is not an image/
        );
    });
    await withFetch(async () => fakeResponse(PNG_BYTES, 404), async () => {
        await assert.rejects(
            downloadPreviews([{ attachment: 'https://cdn.discordapp.com/a.png', name: 'preview-1.png' }]),
            /HTTP 404/
        );
    });
});

test('update can replace previews from a message link', () => {
    const json = updateCommand.data.toJSON();
    const previews = json.options.find((o) => o.name === 'previews');
    assert.ok(previews, 'update needs a previews option to repair broken posts');
    assert.ok(!previews.required);
});
