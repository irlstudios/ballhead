'use strict';

const { SlashCommandBuilder, MessageFlags, ContainerBuilder, TextDisplayBuilder } = require('discord.js');
const { getVideoIdea } = require('../../utils/video_idea_service');
const { VIDEO_IDEAS_ALLOWED_IDS } = require('../../config/constants');
const logger = require('../../utils/logger');

const SPORTS = Object.freeze(['basketball', 'boxing', 'football', 'baseball', 'soccer', 'paintball', 'frisbee']);
// Components V2 caps a message's text at 4000 characters; entries run about 2000.
const MAX_TEXT = 3800;
const UNAVAILABLE = 'Video ideas are unavailable right now. Try again in a few minutes.';

const textContainer = (...texts) => texts
    .filter(Boolean)
    .reduce((c, text) => c.addTextDisplayComponents(new TextDisplayBuilder().setContent(text)), new ContainerBuilder());

module.exports = {
    data: new SlashCommandBuilder()
        .setName('cc-video-idea')
        .setDescription('Get a Gym Class video idea built from top #gymclassvr videos')
        .addStringOption((option) =>
            option
                .setName('sport')
                .setDescription('Which sport (leave empty for any)')
                .setRequired(false)
                .addChoices(...SPORTS.map((s) => ({ name: s[0].toUpperCase() + s.slice(1), value: s })))
        )
        .addStringOption((option) =>
            option
                .setName('players')
                .setDescription('Shooting it alone or with friends')
                .setRequired(false)
                .addChoices({ name: 'Solo', value: 'solo' }, { name: 'With friends', value: 'group' })
        ),
    async execute(interaction) {
        if (!VIDEO_IDEAS_ALLOWED_IDS.includes(interaction.user.id)) {
            return interaction.reply({ content: 'This command is limited to the CC program leads for now.', flags: MessageFlags.Ephemeral });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        try {
            const idea = await getVideoIdea({
                sport: interaction.options.getString('sport'),
                solo: interaction.options.getString('players') === 'solo',
            });
            const container = idea ? textContainer(`-# ${idea.label}`, idea.note, idea.text.slice(0, MAX_TEXT)) : textContainer(UNAVAILABLE);
            await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [container] });
        } catch (error) {
            logger.error('[cc-video-idea] failed:', error.message);
            await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [textContainer(UNAVAILABLE)] });
        }
    },
};
