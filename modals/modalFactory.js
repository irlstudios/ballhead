const { ModalBuilder, ActionRowBuilder, TextInputBuilder, TextInputStyle, TextDisplayBuilder } = require('discord.js');
const modalConfig = require('./modalConfig');
const logger = require('../utils/logger');

function createModal(type) {
    const config = modalConfig[type];
    if (!config) {
        logger.error(`No modal configuration found for type: ${type}`);
        return null;
    }

    const modal = new ModalBuilder()
        .setCustomId(type)
        .setTitle(config.title);

    // Optional text shown above the inputs (it counts toward Discord's 5-component limit).
    if (config.notice) {
        modal.addTextDisplayComponents(new TextDisplayBuilder().setContent(config.notice));
    }

    config.fields.forEach(field => {
        const textInput = new TextInputBuilder()
            .setCustomId(field.id)
            .setLabel(field.label)
            .setStyle(TextInputStyle[field.style] ?? TextInputStyle.Short)
            .setRequired(Boolean(field.required));

        if (field.placeholder) {
            textInput.setPlaceholder(field.placeholder);
        }

        if (field.maxLength) {
            textInput.setMaxLength(field.maxLength);
        }

        const actionRow = new ActionRowBuilder().addComponents(textInput);
        modal.addComponents(actionRow);
    });

    return modal;
}

module.exports = { createModal };
