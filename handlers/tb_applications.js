'use strict';

// True Baller applications, moved from the Dyno form (questions per CB1, 2026-11-18).
// Like the Dyno form: submitting posts the answers to #true-baller-applications and
// grants TB Prospects. Promotion to TB stays a staff decision outside the bot.
const { MessageFlags, ContainerBuilder } = require('discord.js');
const logger = require('../utils/logger');
const { buildTextBlock, noticePayload } = require('../utils/ui');
const { repLine } = require('../utils/rep_summary');
const {
    TB_APPLICATIONS_CHANNEL_ID,
    TB_PROSPECT_ROLE_ID,
    TB_HOLDER_ROLE_IDS,
} = require('../config/constants');

const SUBTITLE = 'True Baller Application';

const blockReason = (roleIds) => {
    if (roleIds.some((id) => TB_HOLDER_ROLE_IDS.includes(id))) {
        return 'You already have a True Baller role, so you cannot apply again.';
    }
    if (roleIds.includes(TB_PROSPECT_ROLE_ID)) {
        return 'You already applied and are a TB Prospect. Staff promote Prospects when they are ready; asking for the role lowers your chances.';
    }
    return null;
};

const tbApplicationLines = ({ discordId, username, agreed, meaning, rep }) => [
    `**Applicant:** <@${discordId}>`,
    `**In-game username:** ${username}`,
    `**Agrees to all TB program rules:** ${agreed ? 'Yes' : 'No'}`,
    `**What "True Baller" means to them:** ${meaning}`,
    rep,
];

const replyNotice = (interaction, text, title) => interaction.reply({
    ...noticePayload(text, { title, subtitle: SUBTITLE }),
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
});

const handleTbApplicationSubmission = async (interaction) => {
    try {
        const discordId = interaction.user.id;
        const member = await interaction.guild.members.fetch(discordId);
        const reason = blockReason([...member.roles.cache.keys()]);
        if (reason) {
            await replyNotice(interaction, reason, 'Cannot Apply');
            return;
        }

        const username = interaction.fields.getTextInputValue('tbUsername').trim();
        const agreed = interaction.fields.getTextInputValue('tbAgree').trim().toLowerCase().startsWith('y');
        const meaning = interaction.fields.getTextInputValue('tbMeaning').trim();
        if (!agreed) {
            await replyNotice(interaction, 'You need to agree to all TB program rules to apply. Answer "Yes" to submit.', 'Rules Not Accepted');
            return;
        }

        const channel = interaction.guild.channels.cache.get(TB_APPLICATIONS_CHANNEL_ID);
        if (!channel) {
            logger.error(`[TB Apply] channel '${TB_APPLICATIONS_CHANNEL_ID}' not found.`);
            await replyNotice(interaction, 'There was an issue submitting your application. Please try again later.', 'Submission Failed');
            return;
        }

        const container = new ContainerBuilder();
        const block = buildTextBlock({
            title: 'New True Baller Application',
            subtitle: `${member.user.tag} | User ID: ${discordId}`,
            lines: tbApplicationLines({ discordId, username, agreed, meaning, rep: await repLine(discordId) }),
        });
        if (block) container.addTextDisplayComponents(block);
        await channel.send({ flags: MessageFlags.IsComponentsV2, components: [container], allowedMentions: { parse: [] } });

        await member.roles.add(TB_PROSPECT_ROLE_ID, 'Submitted a True Baller application')
            .catch((error) => logger.error('[TB Apply] could not add TB Prospects to', discordId, error.message));

        await replyNotice(interaction, 'Your True Baller application was submitted, and you now have the TB Prospects role. Staff review Prospects on their own schedule; please do not ask about your application.', 'Application Submitted');
    } catch (error) {
        logger.error('[TB Apply] submission failed:', error);
        if (!interaction.replied && !interaction.deferred) {
            await replyNotice(interaction, 'There was an error submitting your application. Please try again later.', 'Submission Failed')
                .catch(() => {});
        }
    }
};

module.exports = { handleTbApplicationSubmission, tbApplicationLines, blockReason, SUBTITLE };
