
require('dotenv').config();

const path = require('path');
const express = require('express');

const {
    Client,
    GatewayIntentBits,
    ActivityType,
    EmbedBuilder
} = require('discord.js');

// ==========================================
// CONFIGURATION
// ==========================================

const CONFIG = {
    PORT: process.env.PORT || 3000,
    HOST: '0.0.0.0',

    IMAGE_CHANNEL_ID: '1197723756701950032',

    MAX_IMAGE_SIZE: 10 * 1024 * 1024,

    MAX_RETRIES: 3,
    RETRY_DELAY: 5000,

    STATUS_INTERVAL: 15000,
    HEARTBEAT_INTERVAL: 30000
};

const STATUSES = [
    'sheriff.los-santos.net',
    'A Tradition of Service'
];

// ==========================================
// ENVIRONMENT VALIDATION
// ==========================================

if (!process.env.TOKEN) {
    throw new Error('Missing TOKEN in environment variables.');
}

if (!process.env.IMGUR_CLIENT_ID) {
    throw new Error('Missing IMGUR_CLIENT_ID in environment variables.');
}

// ==========================================
// DISCORD CLIENT
// ==========================================

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent
    ]
});

// ==========================================
// EXPRESS WEB SERVER
// ==========================================

const app = express();

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(CONFIG.PORT, CONFIG.HOST, () => {
    console.log(`[WEB] SHIVA website running on port ${CONFIG.PORT}`);
});

// ==========================================
// UTILITY
// ==========================================

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function formatFileSize(bytes) {
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

// ==========================================
// STATUS ROTATION
// ==========================================

let statusIndex = 0;

function updateStatus() {
    if (!client.user) return;

    const status = STATUSES[statusIndex];

    client.user.setPresence({
        activities: [{
            name: 'SHIVA',
            type: ActivityType.Custom,
            state: status
        }],
        status: 'online'
    });

    statusIndex = (statusIndex + 1) % STATUSES.length;
}

// ==========================================
// HEARTBEAT
// ==========================================

function startHeartbeat() {
    setInterval(() => {
        console.log(
            `[HEARTBEAT] SHIVA is online - ${new Date().toISOString()}`
        );
    }, CONFIG.HEARTBEAT_INTERVAL);
}

// ==========================================
// IMAGE DETECTION
// ==========================================

function isImage(attachment) {
    const imageExtensions = /\.(png|jpe?g|gif|webp|bmp)$/i;

    return (
        attachment.contentType?.startsWith('image/') ||
        imageExtensions.test(attachment.name || '')
    );
}

// ==========================================
// DOWNLOAD IMAGE
// ==========================================

async function downloadImage(url, filename) {
    const response = await fetch(url);

    if (!response.ok || !response.body) {
        throw new Error(`Image download failed: HTTP ${response.status}`);
    }

    const contentType = response.headers.get('content-type') || '';

    if (!contentType.startsWith('image/')) {
        throw new Error('Invalid image content type.');
    }

    const contentLength = Number(
        response.headers.get('content-length') || 0
    );

    if (contentLength > CONFIG.MAX_IMAGE_SIZE) {
        throw new Error('Image exceeds the 10 MB size limit.');
    }

    const reader = response.body.getReader();
    const chunks = [];
    let totalSize = 0;

    try {
        while (true) {
            const { done, value } = await reader.read();

            if (done) break;

            totalSize += value.length;

            if (totalSize > CONFIG.MAX_IMAGE_SIZE) {
                await reader.cancel();
                throw new Error('Image exceeds the 10 MB size limit.');
            }

            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }

    const buffer = Buffer.concat(chunks, totalSize);

    return new Blob([buffer], {
        type: contentType
    });
}

// ==========================================
// IMGUR UPLOAD
// ==========================================

async function uploadToImgur(imageBlob, filename) {
    for (
        let attempt = 1;
        attempt <= CONFIG.MAX_RETRIES;
        attempt++
    ) {
        const form = new FormData();

        form.append('image', imageBlob, filename);

        let response;
        let result;

        try {
            response = await fetch('https://api.imgur.com/3/image', {
                method: 'POST',
                headers: {
                    Authorization: `Client-ID ${process.env.IMGUR_CLIENT_ID}`
                },
                body: form
            });

            result = await response.json().catch(() => null);

        } catch (error) {
            if (attempt === CONFIG.MAX_RETRIES) {
                throw new Error(`Imgur connection failed: ${error.message}`);
            }

            console.warn(
                `[IMGUR] Connection error. Retry ${attempt}/${CONFIG.MAX_RETRIES}.`
            );

            await delay(CONFIG.RETRY_DELAY * attempt);
            continue;
        }

        if (
            response.ok &&
            result?.success &&
            result?.data?.link
        ) {
            return result.data.link;
        }

        const errorMessage =
            typeof result?.data?.error === 'string'
                ? result.data.error
                : `HTTP ${response.status}`;

        const temporaryError =
            response.status === 429 ||
            response.status >= 500 ||
            /over capacity|temporarily unavailable/i.test(errorMessage);

        if (!temporaryError || attempt === CONFIG.MAX_RETRIES) {
            throw new Error(errorMessage);
        }

        console.warn(
            `[IMGUR] ${errorMessage}. Retry ${attempt}/${CONFIG.MAX_RETRIES}.`
        );

        await delay(CONFIG.RETRY_DELAY * attempt);
    }

    throw new Error('Imgur upload failed after all retries.');
}

// ==========================================
// SUCCESS EMBED
// ==========================================

function createImageEmbed(message, attachment, imageUrl) {
    return new EmbedBuilder()
        .setColor(0xE66A91)
        .setTitle('Image Successfully Uploaded')
        .setDescription(
            `**Uploaded by:** ${message.author.tag}\n` +
            `**Filename:** ${attachment.name || 'Unknown'}\n` +
            `**File size:** ${formatFileSize(attachment.size)}\n\n` +
            `[View Image on Imgur](${imageUrl})`
        )
        .setImage(imageUrl)
        .setFooter({
            text: 'SHIVA • Automatic Imgur Upload'
        })
        .setTimestamp();
}

// ==========================================
// FAILURE EMBED
// ==========================================

function createFailureEmbed(attachment) {
    return new EmbedBuilder()
        .setColor(0xE74C3C)
        .setTitle('Image Upload Failed')
        .setDescription(
            `We couldn't upload **${attachment.name || 'your image'}** to Imgur.\n\n` +
            'Imgur may be temporarily unavailable or experiencing high traffic. ' +
            'Please try again in a few moments.'
        )
        .setFooter({
            text: 'SHIVA • Automatic Image Upload'
        })
        .setTimestamp();
}

// ==========================================
// MESSAGE HANDLER
// ==========================================

client.on('messageCreate', async (message) => {
    if (message.author.bot || !message.guild) return;

    if (message.channelId !== CONFIG.IMAGE_CHANNEL_ID) return;

    const attachments = [...message.attachments.values()]
        .filter(isImage);

    if (attachments.length === 0) return;

    const successEmbeds = [];

    for (const attachment of attachments) {
        try {
            console.log(
                `[IMGUR] Processing: ${attachment.name || 'image'}`
            );

            const imageBlob = await downloadImage(
                attachment.url,
                attachment.name || 'image'
            );

            const imageUrl = await uploadToImgur(
                imageBlob,
                attachment.name || 'image'
            );

            successEmbeds.push(
                createImageEmbed(message, attachment, imageUrl)
            );

            console.log(`[IMGUR] Uploaded successfully: ${imageUrl}`);

        } catch (error) {
            console.error(
                `[IMGUR] Failed to upload ${attachment.name || 'image'}:`,
                error.message
            );

            try {
                await message.channel.send({
                    embeds: [
                        createFailureEmbed(attachment)
                    ]
                });

            } catch (sendError) {
                console.error(
                    '[DISCORD] Failed to send failure notification:',
                    sendError.message
                );
            }
        }
    }

    // Discord allows up to 10 embeds per message.

    for (let i = 0; i < successEmbeds.length; i += 10) {
        const batch = successEmbeds.slice(i, i + 10);

        try {
            await message.channel.send({
                embeds: batch
            });

        } catch (error) {
            console.error(
                '[DISCORD] Failed to send success embeds:',
                error.message
            );
        }
    }
});

// ==========================================
// BOT READY
// ==========================================

client.once('ready', () => {
    console.log('====================================');
    console.log(`SHIVA is online as ${client.user.tag}`);
    console.log(`Image Channel: ${CONFIG.IMAGE_CHANNEL_ID}`);
    console.log('====================================');

    updateStatus();

    setInterval(
        updateStatus,
        CONFIG.STATUS_INTERVAL
    );

    startHeartbeat();
});

// ==========================================
// ERROR HANDLING
// ==========================================

client.on('error', (error) => {
    console.error('[DISCORD ERROR]', error);
});

process.on('unhandledRejection', (error) => {
    console.error('[UNHANDLED REJECTION]', error);
});

process.on('uncaughtException', (error) => {
    console.error('[UNCAUGHT EXCEPTION]', error);
    process.exit(1);
});

// ==========================================
// LOGIN
// ==========================================

client.login(process.env.TOKEN).catch((error) => {
    console.error('[LOGIN ERROR]', error);
    process.exit(1);
});
