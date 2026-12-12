'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const canvas = require('canvas');

// handlers/lfg.js captures loadImage at require time, so the switch that makes
// the background fail goes in first; this file runs in its own node:test process.
const realLoadImage = canvas.loadImage;
let backgroundBroken = false;
canvas.loadImage = async (source) => {
    if (backgroundBroken) throw new Error('ENOENT: lfg_background.jpg');
    return realLoadImage(source);
};

const { generateQueueImage } = require('../handlers/lfg');

const queue = { key: 'casual_2v2', size: 4 };
const members = new Map([['1', {}], ['2', {}]]);

test('draws the queue card on the bundled background, with no network', async () => {
    backgroundBroken = false;
    const { attachment, name } = await generateQueueImage(queue, members);
    const image = await realLoadImage(attachment);
    assert.strictEqual(name, 'casual_2v2.png');
    assert.deepStrictEqual([image.width, image.height], [1600, 1600]);
});

test('still draws the queue card when the background cannot be loaded', async () => {
    backgroundBroken = true;
    const { attachment } = await generateQueueImage(queue, members);
    const image = await realLoadImage(attachment);
    assert.deepStrictEqual([image.width, image.height], [800, 400]);
});
