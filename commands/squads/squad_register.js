'use strict';

const { SlashCommandBuilder, MessageFlags, ContainerBuilder, TextDisplayBuilder } = require('discord.js');
const {
    GYM_CLASS_GUILD_ID,
    BOT_BUGS_CHANNEL_ID,
    SQUAD_LEADER_ROLE_ID,
    COMPETITIVE_SQUAD_OWNER_ROLE_ID,
    LEVEL_5_ROLE_ID,
} = require('../../config/constants');
const squadDb = require('../../utils/squad_db');
const logger = require('../../utils/logger');

// Pure registration gate over squad_db rows so every rule is unit-testable.
// Rules preserved from the sheet era: one Casual + one Competitive per owner
// and they must share a name; members must leave before creating; a name
// held by a different owner is taken. A second Competitive squad is a B team
// (own tag, linked to the A team, one per owner) - reopened 2026-08 with no
// gate now that the level-50 requirement died with the wins scrap.
function registrationGate({ userId, squadName, squadType, ownedSquads, membership, nameHolders }) {
    if (!/^[A-Z0-9]{1,4}$/.test(squadName)) {
        return { ok: false, code: 'BAD_NAME' };
    }
    const ownsCasual = ownedSquads.find((s) => s.squad_type === 'Casual');
    const ownsComp = ownedSquads.find((s) => s.squad_type === 'Competitive'
        && (s.parent_squad_id === null || s.parent_squad_id === undefined));
    if (squadType === 'Casual' && ownsCasual) {
        return { ok: false, code: 'HAS_CASUAL' };
    }
    if (squadType === 'Casual' && ownsComp && ownsComp.name !== squadName) {
        return { ok: false, code: 'NAME_MISMATCH', expected: ownsComp.name };
    }
    let bTeamParent = null;
    if (squadType === 'Competitive' && ownsComp) {
        if (ownedSquads.some((s) => s.parent_squad_id !== null && s.parent_squad_id !== undefined)) {
            return { ok: false, code: 'HAS_BTEAM' };
        }
        if (squadName === ownsComp.name) {
            return { ok: false, code: 'BTEAM_SAME_NAME' };
        }
        bTeamParent = ownsComp;
    } else if (squadType === 'Competitive' && ownsCasual && ownsCasual.name !== squadName) {
        return { ok: false, code: 'NAME_MISMATCH', expected: ownsCasual.name };
    }
    if (membership && ownedSquads.length === 0) {
        return { ok: false, code: 'IN_A_SQUAD' };
    }
    if (nameHolders.some((s) => String(s.owner_id) !== String(userId))) {
        return { ok: false, code: 'NAME_TAKEN' };
    }
    return bTeamParent ? { ok: true, bTeam: true, parent: bTeamParent } : { ok: true };
}

function notice(title, lines) {
    const container = new ContainerBuilder();
    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`## ${title}`),
        new TextDisplayBuilder().setContent(lines)
    );
    return { flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, components: [container] };
}

const GATE_COPY = {
    BAD_NAME: ['Invalid Squad Name', 'Squad names must be 1 to 4 letters (A-Z) or numbers (0-9).'],
    HAS_CASUAL: ['Already Own a Casual Squad', 'You already own a Casual squad.'],
    HAS_BTEAM: ['Already Own a B Team', 'You already own an A team and a B team.'],
    BTEAM_SAME_NAME: ['Pick a Different Tag', 'Your B team needs its own tag, different from your A team.'],
    IN_A_SQUAD: ['Leave Your Squad First', 'You must leave your current squad before creating one.'],
    NAME_TAKEN: ['Squad Tag Taken', 'That squad tag is already taken.'],
};

module.exports = {
    cooldown: 604800,
    data: new SlashCommandBuilder()
        .setName('squad-register')
        .setDescription('Register a new Squad.')
        .addStringOption(option =>
            option.setName('squadname')
                .setDescription('The desired name/tag for your Squad (1-4 alphanumeric chars).')
                .setRequired(true))
        .addStringOption(option =>
            option.setName('squadtype')
                .setDescription('Select the intended type for your Squad.')
                .setRequired(true)
                .addChoices(
                    { name: 'Casual', value: 'Casual' },
                    { name: 'Competitive', value: 'Competitive' },
                )),

    registrationGate,

    async execute(interaction) {
        // Squad creation is turned off (2026-12-11). Delete this return to reopen it.
        return interaction.reply(notice('Squad Registration Closed', 'New squads cannot be registered right now.'));
        /* eslint-disable no-unreachable */
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const hasRequiredRole = interaction.member.roles.cache.has(LEVEL_5_ROLE_ID);
        if (!hasRequiredRole) {
            return interaction.editReply(notice('Role Required', `You must have the <@&${LEVEL_5_ROLE_ID}> role to register a squad.`));
        }

        const squadName = interaction.options.getString('squadname').toUpperCase();
        const squadType = interaction.options.getString('squadtype');
        const userId = interaction.user.id;
        const username = interaction.user.username;
        const userTag = interaction.user.tag;

        try {
            const ownedSquads = await squadDb.fetchSquadsByOwner(userId);
            const membership = await squadDb.fetchMembership(userId);
            const nameHolders = await squadDb.fetchSquadsByName(squadName);

            const gate = registrationGate({ userId, squadName, squadType, ownedSquads, membership, nameHolders });
            if (!gate.ok) {
                if (gate.code === 'NAME_MISMATCH') {
                    return interaction.editReply(notice(
                        'Name Must Match',
                        `Your ${squadType} squad must share the same name as your other squad (${gate.expected}).`
                    ));
                }
                const [title, line] = GATE_COPY[gate.code];
                return interaction.editReply(notice(title, line));
            }

            const squadLeaderRole = interaction.guild.roles.cache.get(SQUAD_LEADER_ROLE_ID);
            const competitiveRole = interaction.guild.roles.cache.get(COMPETITIVE_SQUAD_OWNER_ROLE_ID);
            if (!squadLeaderRole || !competitiveRole) {
                return interaction.editReply(notice('Configuration Error', 'Required squad leader roles are missing.'));
            }

            let created;
            try {
                created = await squadDb.createSquad({
                    name: squadName,
                    squadType,
                    ownerId: userId,
                    ownerUsername: username,
                    parentSquadId: gate.bTeam ? gate.parent.id : null,
                });
            } catch (err) {
                // Unique-index backstop: lost a name race to a concurrent registration.
                if (err.code === '23505') {
                    return interaction.editReply(notice('Squad Tag Taken', `The squad tag **${squadName}** is already taken.`));
                }
                throw err;
            }

            // The (name, type) unique index cannot stop a DIFFERENT owner
            // registering the same name under the other type concurrently.
            // Re-check after insert and compensate, so a name never splits
            // across owners.
            // The A team may have transferred away between the gate read and
            // the insert; a cross-owner A/B link must never survive that race.
            if (gate.bTeam) {
                const parentNow = await squadDb.fetchSquadById(gate.parent.id);
                if (!parentNow || String(parentNow.owner_id) !== String(userId)) {
                    await squadDb.setParentSquad(created.id, null);
                    gate.bTeam = false;
                }
            }

            const holdersAfter = await squadDb.fetchSquadsByName(squadName);
            if (holdersAfter.some((s) => String(s.owner_id) !== String(userId))) {
                // Compensation must actually land: a swallowed failure here
                // would keep the row while telling the user it was rejected,
                // recreating the split-owner state this check exists to stop.
                // A throw falls through to the outer catch, which logs and
                // reports the error.
                await squadDb.disbandSquad(created.id, { ownerId: userId });
                return interaction.editReply(notice('Squad Tag Taken', `The squad tag **${squadName}** is already taken.`));
            }

            try {
                await interaction.member.roles.add(squadLeaderRole);
                if (squadType === 'Competitive') await interaction.member.roles.add(competitiveRole);
            } catch (roleError) {
                logger.warn(`Failed to add roles to ${username} (${userId}): ${roleError.message}`);
                await interaction.followUp(notice(
                    'Role Assignment Failed',
                    'Squad created, but some roles could not be assigned.\nPlease check permissions and assign manually.'
                ));
            }

            try {
                await interaction.member.setNickname(`[${squadName}] ${interaction.member.user.username}`);
            } catch (nickError) {
                logger.warn(`Failed to set nickname for ${username}: ${nickError.message}`);
                await interaction.followUp(notice('Nickname Update Failed', 'Squad created, but nickname could not be updated due to permissions.'));
            }

            const bTeamSuffix = gate.bTeam ? ` This is a B team linked to **${gate.parent.name}** - move players between them with \`/squad promote\` and \`/squad demote\`.` : '';
            try {
                const dmContainer = new ContainerBuilder();
                dmContainer.addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(`## Squad Registered\n${squadName}`),
                    new TextDisplayBuilder().setContent(`Your squad **${squadName}** (${squadType}) has been registered.${bTeamSuffix}`)
                );
                await interaction.user.send({ flags: MessageFlags.IsComponentsV2, components: [dmContainer] });
            } catch (dmError) {
                logger.warn(`Failed to send registration DM to ${username}: ${dmError.message}`);
            }

            return interaction.editReply(notice(
                `Squad Registered\n${squadName}`,
                `Squad **${squadName}** (${squadType}) has been registered and configured.${bTeamSuffix}`
            ));
        } catch (error) {
            logger.error(`Error processing /squad register command for ${userTag} (${userId}):`, error);
            try {
                const errorGuild = await interaction.client.guilds.fetch(GYM_CLASS_GUILD_ID);
                const errorChannel = await errorGuild.channels.fetch(BOT_BUGS_CHANNEL_ID);
                const errorContainer = new ContainerBuilder();
                errorContainer.addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(`## Squad Registration Error\n${userTag}`),
                    new TextDisplayBuilder().setContent(`**User:** ${userTag} (${userId})\n**Error:** ${error.message}`)
                );
                await errorChannel.send({ flags: MessageFlags.IsComponentsV2, components: [errorContainer] });
            } catch (logError) {
                logger.error('Failed to log registration error to Discord:', logError);
            }
            return interaction.editReply(notice(
                'Registration Failed',
                `An error occurred while registering your squad: ${error.message || 'Please try again later or contact an admin.'}`
            )).catch(logger.error);
        }
    },
};
