const modalConfig = {
    'report-bug': {
        title: 'Report a Bug',
        fields: [
            {
                id: 'bug-error',
                label: 'What error did you receive?',
                style: 'Paragraph',
                required: true
            },
            {
                id: 'bug-steps',
                label: 'How did you run into this error?',
                style: 'Paragraph',
                required: false
            }
        ],
    },
    'deny-modal': {
        title: 'Denial Form',
        fields: [
            {
                id: 'denial-reason',
                label: 'Reason For Denial',
                style: 'Paragraph',
                required: true
            }
        ],
    },
    'apply-base-league-modal': {
        title: 'Apply for Base League',
        fields: [
            {
                id: 'league-name',
                label: 'League Name',
                placeholder: 'Enter your league name',
                style: 'Short',
                required: true,
            },
            {
                id: 'discord-invite',
                label: 'Discord Invite Link',
                placeholder: 'Enter your Discord server invite link',
                style: 'Short',
                required: true,
            },
        ],
    },
    'deny-league-modal': {
        title: 'Reason for Denial',
        fields: [
            {
                id: 'denial-reason',
                label: 'Reason for Denial',
                placeholder: 'Enter reason for denial',
                style: 'Paragraph',
                required: true,

            },
        ],
    },
    'officialApplicationModal': {
        title: 'Official Application',
        fields: [
            {
                id: 'agreement',
                label: 'Have you read the Officials Program Doc?',
                style: 'Short',
                placeholder: 'Yes/No',
                required: true,
            },
            {
                id: 'banAwareness',
                label: 'Do you understand the Officials Program Doc?',
                placeholder: 'Yes/No',
                style: 'Short',
                required: true,
            },
            {
                id: 'username',
                label: 'In-game username',
                style: 'Short',
                placeholder: 'Enter your username',
                required: true,
            }
        ],
    },
    'ffOfficialApplicationModal': {
        title: 'FF Official Application',
        fields: [
            {
                id: 'ffUsername',
                label: 'In-Game Username',
                style: 'Short',
                placeholder: 'Enter your in-game username',
                required: true,
                maxLength: 50,
            },
            {
                id: 'ffOfficiatingDuration',
                label: 'How long have you been officiating?',
                style: 'Short',
                placeholder: 'e.g. 3 months, 1 year',
                required: true,
                maxLength: 100,
            },
            {
                id: 'ffRulesUnderstanding',
                label: 'Have you read/understand the FF rules?',
                style: 'Short',
                placeholder: 'Yes/No',
                required: true,
                maxLength: 10,
            },
            {
                id: 'ffMotivation',
                label: 'Why do you want to become an FF Official?',
                style: 'Paragraph',
                placeholder: 'Share your motivation',
                required: true,
                maxLength: 900,
            },
            {
                id: 'ffStatsLink',
                label: 'Link to recent FF stats/submissions',
                style: 'Short',
                placeholder: 'Paste a link to your recent FF stats',
                required: true,
                maxLength: 200,
            },
        ],
    },
    'LfgSystem1Create' : {
        title: 'Create LFG Post',
        fields: [
            {
                id: 'inGameUsernameSystem1',
                label: 'In-Game Username',
                placeholder: 'Enter your username',
                style: 'Short',
                required: true,
            },
            {
                id: 'descriptionSystem1',
                label: 'Post Description',
                placeholder: 'Enter your description',
                style: 'Paragraph',
                required: true,
            },
            {
                id: 'startTimeSystem1',
                label: 'Start Time',
                placeholder: 'Start Time',
                style: 'Short',
                required: true,
            },
            {
                id: 'placeSystem1',
                label: 'Place of Gathering',
                placeholder: 'Enter your place of gathering',
                style: 'Short',
                required: true,
            },
        ]
    },
    'LfgSystem2Create' : {
        title: 'Squad Recruitment Post',
        fields: [
            {
                id: 'requirementsSystem2',
                label: 'What are the requirements to join your squad?',
                placeholder: 'Please enter your requirements?',
                style: 'Paragraph',
                required: true,
            },
            {
                id: 'rulesSystem2',
                label: 'What are the rules in your squad? (Optional)',
                placeholder: 'What are the rules in your squad? (Optional)',
                style: 'Short',
                required: true,
            },
            {
                id: 'additionalInfoSystem2',
                label: 'Additional information? (Optional)',
                placeholder: 'Additional information (Optional)',
                style: 'Short',
                required: false,
            },
        ],
    },
    'LfgSystem3Create': {
        title: 'Request Officials for a League Game',
        fields: [
            {
                id: 'leagueNameSystem3',
                label: 'League Name',
                placeholder: 'Enter the name of your league.',
                style: 'Short',
                required: true,
            },
            {
                id: 'gameDetailsSystem3',
                label: 'Game Details',
                placeholder: 'Provide the game details (e.g., teams, date, and time)',
                style: 'Paragraph',
                required: true,
            },
            {
                id: 'officialRequirementsSystem3',
                label: 'Officials Required',
                placeholder: 'Specify the official preference, (e.g : Official Level, or amount of needed)',
                style: 'Paragraph',
                required: true,
            },
        ],
    },
    'rankedSessionModal': {
        title: 'Log Ranked Session',
        fields: [
            {
                id: 'coachName',
                label: 'Coach In-game Name',
                placeholder: 'Enter coach in-game name',
                style: 'Short',
                required: true,
            },
            {
                id: 'participantsName',
                label: 'Participants In-game Name',
                placeholder: 'Enter participants in-game name',
                style: 'Short',
                required: true,
            },
            {
                id: 'madeAttempts',
                label: 'Made Attempts (out of 10)',
                placeholder: 'Enter a number between 0 and 10',
                style: 'Short',
                required: true,
            }
        ],
    },
    'league-checkin-modal': {
        title: 'Monthly League Check-in',
        fields: [
            {
                id: 'activity-notes',
                label: 'Activity notes (optional)',
                placeholder: 'Share what your league has been up to',
                style: 'Paragraph',
                required: false,
            },
        ],
    },
    'update-league-invite-modal': {
        title: 'Update League Invite',
        fields: [
            {
                id: 'new-invite-link',
                label: 'New Discord Invite Link',
                placeholder: 'https://discord.gg/...',
                style: 'Short',
                required: true,
            },
        ],
    },
    'tbApplicationModal': {
        title: 'True Baller Application',
        notice: '**Before you apply:** Violations or loopholes may result in disqualification without notice. TB status may be revoked for inactivity or misconduct. Repeatedly asking or begging for the role may significantly reduce your chances.',
        fields: [
            { id: 'tbUsername', label: 'In-game username', style: 'Short', required: true, maxLength: 50 },
            { id: 'tbAgree', label: 'Do you agree to all TB program rules?', placeholder: 'Yes/No', style: 'Short', required: true, maxLength: 10 },
            { id: 'tbMeaning', label: 'What does "True Baller" mean to you?', style: 'Paragraph', required: true, maxLength: 1000 },
        ],
    },
    'bugSquasherApplicationModal': {
        title: 'Community Bug Squasher Application',
        fields: [
            {
                id: 'cbsRequirementsAware',
                label: 'Aware of the CBS requirements?',
                placeholder: 'Yes/No',
                style: 'Short',
                required: true,
            },
            {
                id: 'cbsNoGuarantee',
                label: 'Aware applying doesn\'t guarantee the role?',
                placeholder: 'Yes/No',
                style: 'Short',
                required: true,
            },
            {
                id: 'cbsTosAware',
                label: 'Aware TOS breaks / begging can bar the role?',
                placeholder: 'Yes/No',
                style: 'Short',
                required: true,
            },
            {
                id: 'cbsMotivation',
                label: 'Why do you want Community Bug Squasher?',
                placeholder: 'Share your motivation',
                style: 'Paragraph',
                required: true,
            },
            {
                id: 'cbsValue',
                label: 'What do you bring vs. other applicants?',
                placeholder: 'What sets you apart',
                style: 'Paragraph',
                required: true,
            },
        ],
    },
    'communityDesignerApplicationModal': {
        title: 'Community Design Team Application',
        fields: [
            {
                id: 'cdtIgn',
                label: 'What\'s your in-game name?',
                placeholder: 'Your Gym Class in-game name',
                style: 'Short',
                required: true,
                maxLength: 50,
            },
            {
                id: 'cdtChallengeHistory',
                label: 'Design Challenge wins or placements?',
                placeholder: 'e.g. Winner of the July Design Challenge, or None',
                style: 'Short',
                required: true,
                maxLength: 150,
            },
            {
                id: 'cdtNoAi',
                label: 'Is your work made without AI tools?',
                placeholder: 'Yes/No',
                style: 'Short',
                required: true,
                maxLength: 10,
            },
            {
                id: 'cdtMotivation',
                label: 'Why do you want to join the team?',
                placeholder: 'Share your motivation',
                style: 'Paragraph',
                required: true,
                maxLength: 900,
            },
            {
                id: 'cdtPortfolioLink',
                label: 'Link to examples of your designs',
                placeholder: 'https://... link to your best court, backboard, or card designs',
                style: 'Short',
                required: true,
                maxLength: 200,
            },
        ],
    },
    'emhApplicationModal': {
        title: 'EMH Application',
        fields: [
            {
                id: 'emhIgn',
                label: 'What\'s your in-game name?',
                placeholder: 'Your Gym Class in-game name',
                style: 'Short',
                required: true,
                maxLength: 50,
            },
            {
                id: 'emhHostingDuration',
                label: 'How long have you been hosting Mini-Games?',
                placeholder: 'e.g. 6 months',
                style: 'Short',
                required: true,
                maxLength: 100,
            },
            {
                id: 'emhRulesRead',
                label: 'Have you read/understand the EMH rules?',
                placeholder: 'Yes/No',
                style: 'Short',
                required: true,
                maxLength: 10,
            },
            {
                id: 'emhMotivation',
                label: 'Why do you want to become an EMH?',
                placeholder: 'Share your motivation',
                style: 'Paragraph',
                required: true,
                maxLength: 900,
            },
            {
                id: 'emhYoutubeLink',
                label: 'Video link to your last hosted Mini-Game',
                placeholder: 'YouTube, Meta, or any video link of your most recent Mini-Game',
                style: 'Short',
                required: true,
                maxLength: 200,
            },
        ],
    },
    'tbProCcApplicationModal': {
        title: 'TB PRO CC Application',
        fields: [
            {
                id: 'tbpccMainLink',
                label: 'Link to your main content channel',
                placeholder: 'TikTok, YouTube, or Instagram profile link',
                style: 'Short',
                required: true,
                maxLength: 200,
            },
            {
                id: 'tbpccBestClip',
                label: 'Link to your best Gym Class video',
                placeholder: 'The video you are most proud of',
                style: 'Short',
                required: true,
                maxLength: 200,
            },
            {
                id: 'tbpccMotivation',
                label: 'Why do you want TB PRO CC?',
                placeholder: 'Share your motivation',
                style: 'Paragraph',
                required: true,
                maxLength: 900,
            },
            {
                id: 'tbpccCommunity',
                label: 'How do you help the Gym Class community?',
                placeholder: 'In game, in Discord, or through your content',
                style: 'Paragraph',
                required: true,
                maxLength: 900,
            },
        ],
    },
};

module.exports = modalConfig;
