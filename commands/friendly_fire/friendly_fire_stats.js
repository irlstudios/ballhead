const { SlashCommandBuilder, MessageFlags, ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize } = require('discord.js');
const { getSheetsClient } = require('../../utils/sheets_cache');
const { getActiveSeason, getTabRows } = require('../../utils/ff_sheet');
const logger = require('../../utils/logger');

const REGISTER_URL = 'https://forms.gle/DKLWrwU9BzBMiT9X7';

function buildTextBlock({ title, subtitle, lines } = {}) {
    const parts = [];
    if (title) {
        parts.push(`## ${title}`);
    }
    if (subtitle) {
        parts.push(subtitle);
    }
    if (Array.isArray(lines) && lines.length > 0) {
        if (parts.length > 0) {
            parts.push('');
        }
        parts.push(...lines.filter(Boolean));
    }
    if (parts.length === 0) {
        return null;
    }
    return new TextDisplayBuilder().setContent(parts.join('\n'));
}

function buildNoticeContainer({ title, subtitle, lines}) {
    const container = new ContainerBuilder();
    const block = buildTextBlock({ title, subtitle, lines });
            if (block) container.addTextDisplayComponents(block);
    return container;
}

// Names a member registered in the "Discord IDs" tab (A: name, B: Discord ID), latest first.
function registeredNames(idRows, discordId) {
    const names = idRows
        .filter(row => (row[1] || '').trim() === discordId)
        .map(row => (row[0] || '').trim())
        .filter(Boolean)
        .reverse();
    return [...new Set(names)];
}

// The stats bot links a row only when its name equals a registered name, so show
// the names on file so a member can spot that they have since changed theirs.
function buildNotLinkedText({ names, season, owner }) {
    const shown = names.slice(0, 3).map(name => `\`${name.replace(/`/g, '').slice(0, 64)}\``).join(', ');
    const lines = [
        `No ${season} stats under ${owner ? `${owner}'s` : 'your'} registered in-game name: ${shown}`,
        'Stats update once a day around midnight ET, after an official posts them and they are approved.'
    ];
    if (!owner) {
        lines.push(`**Changed your in-game name?** Register again with the exact name you played under and your stats will link at the next update, as long as the season is still running: ${REGISTER_URL}`);
    }
    return lines.join('\n');
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ff-stats')
        .setDescription('Get tournament stats for a user')
        .addUserOption(option =>
            option.setName('user')
                .setDescription('The user to look up')
                .setRequired(false)),
    async execute(interaction) {
        const interactionAgeMs = Date.now() - interaction.createdTimestamp;
        if (interactionAgeMs > 2500) {
            logger.warn(`[ff-stats] Interaction too old to defer (${interactionAgeMs}ms).`);
            return;
        }
        try {
            await interaction.deferReply();
        } catch (error) {
            if (error?.code === 10062) {
                logger.warn('[ff-stats] Interaction expired before deferReply.');
                return;
            }
            throw error;
        }

        const user = interaction.options.getUser('user') || interaction.user;
        const discordId = user.id;

        const sheets = await getSheetsClient();

        const activeSeason = await getActiveSeason(sheets);

        if (!activeSeason) {
            const emptyContainer = buildNoticeContainer({
                title: 'No Season Data',

                lines: ['No valid season sheets found.']
            });
            return interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [emptyContainer] });
        }

        const latestSeason = activeSeason.title;
        const rows = await getTabRows(sheets, latestSeason, 'A:H');
        if (!rows || rows.length < 2) {
            const emptyContainer = buildNoticeContainer({
                title: 'Stats Unavailable',

                lines: ['The stats sheet is empty or invalid.']
            });
            return interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [emptyContainer] });
        }

        const headers = rows[0];
        const dataRows = rows.slice(1);
        const discordIdIndex = headers.indexOf('DiscordID');

        const userRow = dataRows.find(row => row[discordIdIndex] === discordId);

        if (!userRow) {
            const idRows = await getTabRows(sheets, 'Discord IDs', 'A:C');
            const names = registeredNames(idRows, discordId);
            const isSelf = user.id === interaction.user.id;
            if (names.length > 0) {
                return interaction.editReply({
                    flags: MessageFlags.IsComponentsV2,
                    components: [new TextDisplayBuilder().setContent(
                        buildNotLinkedText({ names, season: latestSeason, owner: isSelf ? null : user.username })
                    )]
                });
            }
            if (isSelf) {
                return interaction.editReply({
                    flags: MessageFlags.IsComponentsV2,
                    components: [
                        new TextDisplayBuilder().setContent('You haven\'t signed up yet.'),
                        new TextDisplayBuilder().setContent(`Register here: ${REGISTER_URL}`)
                    ]
                });
            } else {
                return interaction.editReply({
                    flags: MessageFlags.IsComponentsV2,
                    components: [new TextDisplayBuilder().setContent(`${user.username} hasn't signed up yet.`)]
                });
            }
        }

        const name = userRow[0] || 'Unknown';
        const points = userRow[1] || '0';
        const blocks = userRow[2] || '0';
        const steals = userRow[3] || '0';
        const wins = userRow[4] || '0';
        const gamesPlayed = userRow[5] || '0';
        const mmr = userRow[6] || '0';

        const statsContainer = new ContainerBuilder()
            .setAccentColor(0xFF6B00)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(`## ${name}`),
                new TextDisplayBuilder().setContent(`MMR: **${mmr}**`)
            )
            .addSeparatorComponents(
                new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
            )
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent([
                    `**Points:** ${points}`,
                    `**Blocks:** ${blocks}`,
                    `**Steals:** ${steals}`
                ].join('\n')),
                new TextDisplayBuilder().setContent([
                    `**Wins:** ${wins}`,
                    `**Games:** ${gamesPlayed}`
                ].join('\n'))
            )
            .addSeparatorComponents(
                new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small)
            )
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(`-# Friendly Fire ${latestSeason}`)
            );

        await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [statsContainer] });
    } };
