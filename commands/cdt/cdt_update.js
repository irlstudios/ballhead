'use strict';

const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const logger = require('../../utils/logger');
const { noticePayload } = require('../../utils/ui');
const { updateCdtDesign, commitCdtFileVersion } = require('../../db');
const {
    SUBTITLE,
    rejectNonLead,
    resolveFilesInput,
    fetchLinkedMessage,
    toPreviewPayloads,
    downloadPreviews,
    extractGalleryPayloads,
    buildDesignPostPayload,
    fetchDesignThread,
    respondDesignAutocomplete,
    resolveDesignOption,
} = require('../../utils/cdt_designs');
const { putDesignFiles, deleteDesignFiles } = require('../../utils/cdt_storage');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('cdt-update')
        .setDescription('Update a published design\'s info or files (team leads)')
        .addStringOption((option) => option
            .setName('design')
            .setDescription('The design to update')
            .setAutocomplete(true)
            .setRequired(true))
        .addStringOption((option) => option
            .setName('title')
            .setDescription('New title')
            .setMaxLength(90))
        .addStringOption((option) => option
            .setName('description')
            .setDescription('New text for the public post')
            .setMaxLength(1500))
        .addStringOption((option) => option
            .setName('credit')
            .setDescription('New credit name')
            .setMaxLength(60))
        .addStringOption((option) => option
            .setName('files')
            .setDescription('Message link or attachment link(s) with the new files (replaces all served files)'))
        .addStringOption((option) => option
            .setName('previews')
            .setDescription('Message link with new preview images (replaces the images on the public post)')),
    autocomplete: respondDesignAutocomplete,
    async execute(interaction) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        if (await rejectNonLead(interaction)) {
            return;
        }

        try {
            const design = await resolveDesignOption(interaction);
            if (!design) {
                return;
            }

            const title = interaction.options.getString('title');
            const description = interaction.options.getString('description');
            const credit = interaction.options.getString('credit');
            const filesLink = interaction.options.getString('files');
            const previewsLink = interaction.options.getString('previews');

            if (!title && !description && !credit && !filesLink && !previewsLink) {
                await interaction.editReply({
                    ...noticePayload(
                        'Provide at least one of: title, description, credit, files, or previews.',
                        { title: 'Nothing To Update', subtitle: SUBTITLE }
                    ),
                });
                return;
            }

            const changed = [];

            // Load and verify the post's previews before changing anything, so
            // a dead image link fails the whole update instead of half of it.
            const editsPost = Boolean(title || description || credit || previewsLink);
            let post = null;
            if (editsPost) {
                const thread = await fetchDesignThread(interaction.client, design);
                const starter = thread ? await thread.fetchStarterMessage() : null;
                let payloads = starter ? extractGalleryPayloads(starter.components) : [];
                if (previewsLink) {
                    const { message, error } = await fetchLinkedMessage(interaction, previewsLink);
                    if (error) {
                        await interaction.editReply({
                            ...noticePayload(error, { title: 'Bad Previews Link', subtitle: SUBTITLE }),
                        });
                        return;
                    }
                    payloads = toPreviewPayloads(message);
                    if (payloads.length === 0) {
                        await interaction.editReply({
                            ...noticePayload(
                                'The previews message has no image attachments.',
                                { title: 'No Previews Found', subtitle: SUBTITLE }
                            ),
                        });
                        return;
                    }
                }
                // Never rebuild a post whose previews cannot be recovered.
                if (starter && payloads.length > 0) {
                    post = { thread, starter, previews: await downloadPreviews(payloads) };
                }
            }

            if (filesLink) {
                const filesResult = await resolveFilesInput(interaction, filesLink);
                if (filesResult.error) {
                    await interaction.editReply({
                        ...noticePayload(filesResult.error, { title: 'Bad Files Link', subtitle: SUBTITLE }),
                    });
                    return;
                }
                const newVersion = design.file_version + 1;
                try {
                    await putDesignFiles(design.design_id, newVersion, filesResult.files);
                } catch (uploadError) {
                    await deleteDesignFiles(design.design_id, newVersion).catch(() => {});
                    throw uploadError;
                }
                const committed = await commitCdtFileVersion(design.design_id, design.file_version, newVersion);
                if (!committed) {
                    await deleteDesignFiles(design.design_id, newVersion).catch(() => {});
                    await interaction.editReply({
                        ...noticePayload(
                            'Someone else updated this design\'s files at the same time. Re-run the command to apply yours.',
                            { title: 'Update Conflict', subtitle: SUBTITLE }
                        ),
                    });
                    return;
                }
                await deleteDesignFiles(design.design_id, design.file_version)
                    .catch((cleanupError) => logger.error('Failed to delete old CDT design files:', cleanupError));
                changed.push('files');
            }

            let postUpdated = true;
            if (editsPost) {
                // Edit the public post first so the database never claims text
                // the forum does not show.
                if (post) {
                    await post.starter.edit({
                        ...buildDesignPostPayload({
                            designId: design.design_id,
                            title: title || design.title,
                            category: design.category,
                            description: description || design.description,
                            designerId: design.designer_id,
                            creditName: credit || design.credit_name,
                            previewNames: post.previews.map((p) => p.name),
                        }),
                        files: post.previews,
                        attachments: [],
                    });
                    if (title && post.thread.name !== title) {
                        await post.thread.setName(title.slice(0, 100));
                    }
                } else {
                    postUpdated = false;
                }
                await updateCdtDesign(design.design_id, {
                    title: title ?? undefined,
                    description: description ?? undefined,
                    creditName: credit ?? undefined,
                });
                if (title) changed.push('title');
                if (description) changed.push('description');
                if (credit) changed.push('credit');
                if (previewsLink && post) changed.push('previews');
            }

            await interaction.editReply({
                ...noticePayload(
                    [
                        `Design #${design.design_id} updated: ${changed.join(', ') || 'nothing'}.`,
                        postUpdated ? null : 'Warning: the forum post could not be found, so it was not edited.',
                    ],
                    { title: 'Design Updated', subtitle: SUBTITLE }
                ),
            });
        } catch (error) {
            logger.error('Error updating CDT design:', error);
            await interaction.editReply({
                ...noticePayload(
                    [
                        'There was an error updating the design. Please try again.',
                        `Reason: ${error.message || 'unknown'}`,
                    ],
                    { title: 'Update Failed', subtitle: SUBTITLE }
                ),
            }).catch(() => {});
        }
    },
};
