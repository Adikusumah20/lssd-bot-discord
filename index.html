
require('dotenv').config();

const {
    Client,
    GatewayIntentBits,
    ActivityType
} = require('discord.js');

const setupUploader = require('./upload');

const TOKEN = process.env.TOKEN;

if (!TOKEN) {
    console.error('[LSSD STATUS] TOKEN tidak ditemukan di file .env');
    process.exit(1);
}

if (typeof setupUploader !== 'function') {
    console.error('[LSSD STATUS] upload.js tidak mengekspor setupUploader dengan benar.');
    process.exit(1);
}

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent
    ]
});

// ==================================================
// CONNECT IMAGE UPLOADER
// ==================================================

setupUploader(client);

// ==================================================
// STATUS ROTATION
// ==================================================

const STATUSES = [
    'sheriff.los-santos.net',
    'A Tradition of Service'
];

const STATUS_INTERVAL = 15_000;

let statusIndex = 0;
let statusTimer = null;

function updateStatus() {
    if (!client.user) return;

    const currentStatus = STATUSES[statusIndex];

    try {
        client.user.setPresence({
            status: 'online',
            activities: [
                {
                    name: 'Custom Status',
                    type: ActivityType.Custom,
                    state: currentStatus
                }
            ]
        });

        console.log(`[LSSD STATUS] Status updated: ${currentStatus}`);

        statusIndex = (statusIndex + 1) % STATUSES.length;
    } catch (error) {
        console.error('[LSSD STATUS] Failed to update status:', error);
    }
}

// ==================================================
// DISCORD READY
// ==================================================

client.once('ready', () => {
    console.log(`[LSSD STATUS] Logged in as ${client.user.tag}`);

    updateStatus();

    statusTimer = setInterval(
        updateStatus,
        STATUS_INTERVAL
    );

    console.log('[LSSD STATUS] Automatic rotation enabled.');
    console.log('[LSSD] Image uploader connected.');
});

// ==================================================
// ERROR HANDLING
// ==================================================

client.on('error', (error) => {
    console.error('[LSSD STATUS] Discord client error:', error);
});

client.on('shardError', (error) => {
    console.error('[LSSD STATUS] Gateway connection error:', error);
});

// ==================================================
// SHUTDOWN
// ==================================================

let shuttingDown = false;

function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;

    console.log(`[LSSD STATUS] Received ${signal}. Shutting down...`);

    if (statusTimer) {
        clearInterval(statusTimer);
        statusTimer = null;
    }

    client.destroy();

    const forceExit = setTimeout(() => {
        console.error('[LSSD] Forced shutdown after timeout.');
        process.exit(1);
    }, 5000);

    forceExit.unref();

    setupUploader.close(() => {
        clearTimeout(forceExit);
        console.log('[LSSD] Shutdown completed.');
        process.exit(0);
    });
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

// ==================================================
// LOGIN
// ==================================================

client.login(TOKEN).catch((error) => {
    console.error('[LSSD STATUS] Login failed:', error);

    client.destroy();

    setupUploader.close(() => {
        process.exit(1);
    });
});
