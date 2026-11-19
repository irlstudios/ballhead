'use strict';

// One "Rep" line for program application reviews. The rep tables (rep_events,
// rep_level_roles) are written by the Laces bot in this same database; the
// rules live in laces/client/src/rep/rules.js.
const logger = require('./logger');

// ponytail: "current season" is the newest season in the ledger, so for the first
// hour or so of a new season this still shows last season. Copy Laces' seasonOf
// if that ever matters.
const REP_QUERY = `
    SELECT e.season, SUM(e.amount)::int AS total, COALESCE(l.level, 0)::int AS level
    FROM rep_events e
    LEFT JOIN rep_level_roles l ON l.user_id = e.user_id
    WHERE e.user_id = $1 AND e.season = (SELECT MAX(season) FROM rep_events)
    GROUP BY e.season, l.level`;

const formatRepLine = (rep) => {
    if (!rep) return '**Rep:** none yet';
    const level = rep.level ? `Level ${rep.level}` : 'no level yet';
    return `**Rep (Season ${rep.season}):** ${rep.total} rep, ${level}`;
};

const repLine = async (userId, query = require('../db').executeQuery) => {
    try {
        const { rows } = await query(REP_QUERY, [userId]);
        return formatRepLine(rows[0] || null);
    } catch (error) {
        logger.error('[Rep] lookup failed for', userId, error.message);
        return '**Rep:** unavailable';
    }
};

module.exports = { formatRepLine, repLine };
