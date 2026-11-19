const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { createModal } = require('../../modals/modalFactory');
const { noticePayload } = require('../../utils/ui');
const { blockReason, SUBTITLE } = require('../../handlers/tb_applications');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('apply-tb')
        .setDescription('Apply for the True Baller program'),
    async execute(interaction) {
        const member = await interaction.guild.members.fetch(interaction.user.id);
        const reason = blockReason([...member.roles.cache.keys()]);
        const modal = reason ? null : createModal('tbApplicationModal');
        if (modal) {
            await interaction.showModal(modal);
            return;
        }
        await interaction.reply({
            ...noticePayload(
                reason || 'Error loading the application form. Please try again soon.',
                { title: reason ? 'Cannot Apply' : 'Form Unavailable', subtitle: SUBTITLE }
            ),
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
        });
    }
};
