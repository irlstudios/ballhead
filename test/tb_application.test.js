'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const modalConfig = require('../modals/modalConfig');
const { createModal } = require('../modals/modalFactory');
const constants = require('../config/constants');
const applyCommand = require('../commands/general_applications/apply_tb');
const { tbApplicationLines, blockReason } = require('../handlers/tb_applications');

const modal = modalConfig.tbApplicationModal;

test('TB modal has CB1\'s 3 questions with Discord-legal labels', () => {
    assert.ok(modal, 'tbApplicationModal missing from modalConfig');
    assert.ok(modal.title.length <= 45);
    assert.deepStrictEqual(modal.fields.map((f) => f.id), ['tbUsername', 'tbAgree', 'tbMeaning']);
    for (const field of modal.fields) {
        assert.ok(field.label.length <= 45, `label too long (${field.label.length}): ${field.label}`);
    }
    assert.match(modal.notice, /Violations or loopholes may result in disqualification without notice/);
});

test('the built modal shows the disclaimer first, then the 3 inputs (max 5 components)', () => {
    const json = createModal('tbApplicationModal').toJSON();
    assert.strictEqual(json.components.length, 4);
    assert.strictEqual(json.components[0].type, 10); // TextDisplay
    assert.match(json.components[0].content, /begging for the role/);
});

test('constants hold the TB applications channel, Prospect role and TB roles', () => {
    assert.strictEqual(constants.TB_APPLICATIONS_CHANNEL_ID, '1082181953966575626');
    assert.strictEqual(constants.TB_PROSPECT_ROLE_ID, '1007377852787867729');
    assert.ok(constants.TB_HOLDER_ROLE_IDS.includes('863653826627895317'));
});

test('blockReason: TB holders and current Prospects cannot apply again', () => {
    assert.match(blockReason(['863653826627895317']), /already/i);
    assert.match(blockReason(['1007377852787867729']), /already applied/i);
    assert.strictEqual(blockReason(['123']), null);
});

test('application post lists the answers and the rep line', () => {
    const lines = tbApplicationLines({
        discordId: '42', username: 'Chr1stmas', agreed: true, meaning: 'helping new players', rep: '**Rep:** none yet',
    });
    assert.deepStrictEqual(lines, [
        '**Applicant:** <@42>',
        '**In-game username:** Chr1stmas',
        '**Agrees to all TB program rules:** Yes',
        '**What "True Baller" means to them:** helping new players',
        '**Rep:** none yet',
    ]);
});

test('command is apply-tb (shown to players as /apply tb)', () => {
    assert.strictEqual(applyCommand.data.toJSON().name, 'apply-tb');
});
