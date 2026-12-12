'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

// Stub every side-effecting dependency through the require cache so the manager
// runs without Discord, Postgres or Sheets.
const stub = (relative, exports) => {
    const file = require.resolve(path.join('..', relative));
    require.cache[file] = { id: file, filename: file, loaded: true, exports };
};

const session = { id: 544, guildId: 'g', channelId: 'vc', hostId: 'host', hostName: 'h', startedAt: new Date() };
const live = { ...session, activityStartedAt: new Date() };
const noop = async () => {};

stub('utils/logger', { info: () => {}, error: () => {}, warn: () => {} });
stub('utils/host_session_sheet', { appendSessionRow: async () => true });
stub('utils/host_session_dms', {
    sendHostDm: noop,
    trackingStartedNotice: () => ({}),
    wrapUpNotice: () => ({}),
    endedWithoutTrackingNotice: () => ({}),
    fallbackTrackingNotice: () => ({}),
});
stub('utils/host_session_queries', {
    createSession: async () => session,
    markSessionLive: async () => live,
    endSession: async () => ({ ...live, endedAt: new Date() }),
    setNudgeMessageId: noop,
    closeAllMemberIntervals: noop,
    listSessionMembers: async () => [],
    markSheetWritten: noop,
});

const manager = require('../utils/host_session_manager');

// Regression: session 544's host left while the first general-chat invite was
// being sent. postNudge re-indexed the ended session and the nudge loop kept
// posting "is hosting an EMH session" every 15 minutes for days.
test('a host leaving while the first nudge is in flight leaves no live session and no invite', async () => {
    const deleted = [];
    const hostLeaves = () => manager.onVoiceStateUpdate(
        { channelId: 'vc', channel: null, member: { id: 'host', user: { bot: false } } },
        { channelId: null, member: { id: 'host', user: { bot: false } } },
        client,
    );
    const general = {
        isTextBased: () => true,
        send: async () => {
            await hostLeaves();
            return { id: 'nudge-1' };
        },
        messages: { delete: async (id) => { deleted.push(id); } },
    };
    const client = { channels: { fetch: async (id) => (id === 'vc' ? {} : general) } };
    const channel = {
        id: 'vc',
        name: "h's Room",
        client,
        guild: { id: 'g', roles: { everyone: 'everyone' }, members: { me: { permissions: { has: () => true } } } },
        permissionOverwrites: { edit: noop },
        setName: noop,
    };
    const hostMember = { id: 'host', displayName: 'h', presence: { activities: [{ type: 0, name: 'Gym Class' }] } };

    await manager.startSession({ channel, hostMember });

    assert.strictEqual(manager.getSessionByChannel('vc'), null);
    assert.deepStrictEqual(deleted, ['nudge-1']);
});
