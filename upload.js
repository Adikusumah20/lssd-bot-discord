
'use strict';

require('dotenv').config();

const express = require('express');
const path = require('path');

const {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags
} = require('discord.js');

// ==================================================
// ENVIRONMENT
// ==================================================

const IMGBB_API_KEY = process.env.IMGBB_API_KEY;
const PORT = Number(process.env.PORT) || 3000;

if (!IMGBB_API_KEY) {
    throw new Error(
        '[LSSD UPLOADER] IMGBB_API_KEY not found in .env'
    );
}

if (
    typeof fetch !== 'function' ||
    typeof FormData !== 'function' ||
    typeof Blob !== 'function' ||
    typeof AbortSignal.timeout !== 'function'
) {
    throw new Error(
        '[LSSD UPLOADER] Node.js 20 or newer is required.'
    );
}

// ==================================================
// CONFIGURATION
// ==================================================

const CONFIG = {
    CHANNEL_ID: '1197723756701950032',

    MAX_FILE_SIZE: 10 * 1024 * 1024,

    DOWNLOAD_TIMEOUT: 30_000,
    UPLOAD_TIMEOUT: 60_000,

    DELETE_TTL: 24 * 60 * 60 * 1000,

    TYPING_INTERVAL: 8_000,

    CDN_HOSTS: [
        'cdn.discordapp.com',
        'media.discordapp.net'
    ],

    IMAGE_TYPES: {
        'image/png': '.png',
        'image/jpeg': '.jpg',
        'image/gif': '.gif',
        'image/webp': '.webp',
        'image/bmp': '.bmp'
    },

    IMGBB_HOSTS: [
        'ibb.co',
        'www.ibb.co',
        'i.ibb.co'
    ]
};

const COLORS = {
    GOLD: 0xC6A15B,
    RED: 0xC0392B
};

// ==================================================
// STATE
// ==================================================

const deleteStore = new Map();

let uploaderInitialized = false;

// ==================================================
// EXPRESS SERVER
// ==================================================

const app = express();

app.disable('x-powered-by');

app.get('/', (req, res) => {
    res.sendFile(
        path.join(__dirname, 'index.html'),
        (error) => {
            if (error && !res.headersSent) {
                res.status(200).send(
                    'LSSD Image Uploader is operational.'
                );
            }
        }
    );
});

app.get('/health', (req, res) => {
    res.status(200).json({
        service: 'LSSD Image Uploader',
        status: 'online',
        timestamp: new Date().toISOString()
    });
});

const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
        `[LSSD UPLOADER] Web server listening on port ${PORT}`
    );
});

server.on('error', (error) => {
    console.error(
        '[LSSD UPLOADER] Express server error:',
        error
    );
});

// ==================================================
// IMAGE SIGNATURE DETECTION
// ==================================================

function detectImageType(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 14) {
        return null;
    }

    // PNG
    if (
        buffer.subarray(0, 8).equals(
            Buffer.from([
                0x89, 0x50, 0x4E, 0x47,
                0x0D, 0x0A, 0x1A, 0x0A
            ])
        )
    ) {
        return 'image/png';
    }

    // JPEG
    if (
        buffer[0] === 0xFF &&
        buffer[1] === 0xD8 &&
        buffer[2] === 0xFF
    ) {
        return 'image/jpeg';
    }

    // GIF
    const gifHeader = buffer
        .subarray(0, 6)
        .toString('ascii');

    if (
        gifHeader === 'GIF87a' ||
        gifHeader === 'GIF89a'
    ) {
        return 'image/gif';
    }

    // WEBP
    if (
        buffer.toString('ascii', 0, 4) === 'RIFF' &&
        buffer.toString('ascii', 8, 12) === 'WEBP'
    ) {
        return 'image/webp';
    }

    // BMP
    if (
        buffer[0] === 0x42 &&
        buffer[1] === 0x4D
    ) {
        return 'image/bmp';
    }

    return null;
}

// ==================================================
// IMAGE VALIDATION
// ==================================================

function isImageAttachment(attachment) {
    const extension = path.extname(
        attachment.name || ''
    ).toLowerCase();

    const mime = attachment.contentType
        ?.split(';')[0]
        .trim()
        .toLowerCase();

    return (
        Object.values(CONFIG.IMAGE_TYPES).includes(extension) ||
        (
            mime &&
            Object.hasOwn(CONFIG.IMAGE_TYPES, mime)
        )
    );
}

function sanitizeFilename(filename, contentType) {
    const originalName = filename || 'lssd-image';

    const baseName = path.basename(
        originalName,
        path.extname(originalName)
    );

    const safeBaseName = baseName
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .replace(/_+/g, '_')
        .slice(0, 80) || 'lssd-image';

    const extension =
        CONFIG.IMAGE_TYPES[contentType] || '.png';

    return `${safeBaseName}${extension}`;
}

// ==================================================
// URL VALIDATION
// ==================================================

function isAllowedDiscordCDN(url) {
    try {
        const parsed = new URL(url);

        return (
            parsed.protocol === 'https:' &&
            !parsed.username &&
            !parsed.password &&
            CONFIG.CDN_HOSTS.includes(parsed.hostname)
        );
    } catch {
        return false;
    }
}

function isAllowedImgBBURL(url) {
    if (!url) return false;

    try {
        const parsed = new URL(url);

        return (
            parsed.protocol === 'https:' &&
            !parsed.username &&
            !parsed.password &&
            CONFIG.IMGBB_HOSTS.includes(parsed.hostname)
        );
    } catch {
        return false;
    }
}

// ==================================================
// DOWNLOAD IMAGE FROM DISCORD
// ==================================================

async function downloadImage(attachment) {
    if (!isAllowedDiscordCDN(attachment.url)) {
        throw new Error(
            'Attachment URL is not from an approved Discord CDN.'
        );
    }

    if (
        Number(attachment.size) > CONFIG.MAX_FILE_SIZE
    ) {
        throw new Error(
            'Image exceeds the maximum file size of 10 MB.'
        );
    }

    const response = await fetch(attachment.url, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(
            CONFIG.DOWNLOAD_TIMEOUT
        )
    });

    if (!response.ok) {
        throw new Error(
            `Image download failed: HTTP ${response.status}.`
        );
    }

    if (!response.body) {
        throw new Error(
            'Image download returned an empty response.'
        );
    }

    const declaredLength = Number(
        response.headers.get('content-length') || 0
    );

    if (declaredLength > CONFIG.MAX_FILE_SIZE) {
        throw new Error(
            'Downloaded image exceeds the 10 MB limit.'
        );
    }

    const reader = response.body.getReader();
    const chunks = [];

    let totalSize = 0;

    try {
        while (true) {
            const { done, value } = await reader.read();

            if (done) break;

            totalSize += value.byteLength;

            if (totalSize > CONFIG.MAX_FILE_SIZE) {
                throw new Error(
                    'Downloaded image exceeds the 10 MB limit.'
                );
            }

            chunks.push(Buffer.from(value));
        }
    } catch (error) {
        await reader.cancel().catch(() => {});
        throw error;
    } finally {
        reader.releaseLock();
    }

    const buffer = Buffer.concat(chunks);

    if (!buffer.length) {
        throw new Error('Downloaded image is empty.');
    }

    const contentType = detectImageType(buffer);

    if (!contentType) {
        throw new Error(
            'Invalid image. Supported formats: PNG, JPEG, GIF, WEBP and BMP.'
        );
    }

    return {
        buffer,
        contentType,
        size: buffer.length
    };
}

// ==================================================
// UPLOAD IMAGE TO IMGBB
// ==================================================

async function uploadToImgBB(image, filename) {
    const endpoint = new URL(
        'https://api.imgbb.com/1/upload'
    );

    endpoint.searchParams.set(
        'key',
        IMGBB_API_KEY
    );

    const form = new FormData();

    form.append(
        'image',
        new Blob(
            [image.buffer],
            {
                type: image.contentType
            }
        ),
        filename
    );

    form.append(
        'name',
        path.parse(filename).name
    );

    const response = await fetch(endpoint, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(
            CONFIG.UPLOAD_TIMEOUT
        )
    });

    let result;

    try {
        result = await response.json();
    } catch {
        throw new Error(
            'ImgBB returned an invalid JSON response.'
        );
    }

    if (
        !response.ok ||
        !result.success ||
        !result.data
    ) {
        throw new Error(
            result.error?.message ||
            result.status_txt ||
            `ImgBB HTTP ${response.status}`
        );
    }

    const imageUrl = result.data.url;

    if (!isAllowedImgBBURL(imageUrl)) {
        throw new Error(
            'ImgBB returned an invalid image URL.'
        );
    }

    const viewerUrl =
        result.data.url_viewer || imageUrl;

    const deleteUrl =
        result.data.delete_url || null;

    return {
        url: imageUrl,

        viewerUrl: isAllowedImgBBURL(viewerUrl)
            ? viewerUrl
            : imageUrl,

        deleteUrl: isAllowedImgBBURL(deleteUrl)
            ? deleteUrl
            : null,

        size: Number(result.data.size) || image.size
    };
}

// ==================================================
// SUCCESS EMBED
// ==================================================

function createSuccessEmbed(imageData) {
    return new EmbedBuilder()
        .setColor(COLORS.GOLD)
        .setImage(imageData.url);
}

// ==================================================
// FAILURE EMBED
// ==================================================

function createFailureEmbed(error) {
    const safeError = String(
        error.message || error
    )
        .replace(/[`@\n\r]/g, ' ')
        .slice(0, 900);

    return new EmbedBuilder()
        .setColor(COLORS.RED)
        .setDescription(
            '**IMAGE UPLOAD FAILED**\n' +
            'The submitted image could not be processed. Please try again.'
        )
        .addFields({
            name: 'Error Details',
            value: `\`${safeError}\``
        })
        .setFooter({
            text: 'LSSD • Image Processing System'
        })
        .setTimestamp();
}

// ==================================================
// DELETE BUTTON
// ==================================================

function createDeleteButton(messageId) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`lssd_delete_${messageId}`)
            .setLabel('Delete')
            .setStyle(ButtonStyle.Danger)
            .setEmoji('🗑️')
    );
}

function createDeleteLinkButton(deleteUrl) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setLabel('Open ImgBB Delete Page')
            .setStyle(ButtonStyle.Link)
            .setURL(deleteUrl)
    );
}

// ==================================================
// SEND SUCCESS RESPONSE
// ==================================================

async function sendSuccessResponse(
    message,
    uploadedImage
) {
    const embed = createSuccessEmbed(uploadedImage);

    const sentMessage = await message.reply({
        content: [
            uploadedImage.url,
            'Uploaded via ImgBB'
        ].join('\n'),

        embeds: [embed],

        allowedMentions: {
            parse: []
        },

        failIfNotExists: false
    });

    if (uploadedImage.deleteUrl) {
        deleteStore.set(sentMessage.id, {
            userId: message.author.id,
            deleteUrl: uploadedImage.deleteUrl,
            expiresAt: Date.now() + CONFIG.DELETE_TTL
        });

        try {
            await sentMessage.edit({
                components: [
                    createDeleteButton(sentMessage.id)
                ]
            });
        } catch (error) {
            deleteStore.delete(sentMessage.id);

            console.error(
                '[LSSD UPLOADER] Delete button error:',
                error
            );
        }
    }

    return sentMessage;
}

// ==================================================
// PROCESS SINGLE IMAGE
// ==================================================

async function processImage(message, attachment) {
    try {
        console.log(
            `[LSSD UPLOADER] Processing ${attachment.name || attachment.id} from ${message.author.tag}`
        );

        const image = await downloadImage(attachment);

        const filename = sanitizeFilename(
            attachment.name,
            image.contentType
        );

        const uploadedImage = await uploadToImgBB(
            image,
            filename
        );

        await sendSuccessResponse(
            message,
            uploadedImage
        );

        console.log(
            `[LSSD UPLOADER] Successfully uploaded ${filename}`
        );

        console.log(
            `[LSSD UPLOADER] Image URL: ${uploadedImage.url}`
        );

        return true;

    } catch (error) {
        console.error(
            '[LSSD UPLOADER] Image processing failed:',
            error
        );

        try {
            await message.reply({
                embeds: [
                    createFailureEmbed(error)
                ],

                allowedMentions: {
                    parse: []
                },

                failIfNotExists: false
            });
        } catch (sendError) {
            console.error(
                '[LSSD UPLOADER] Could not send failure response:',
                sendError
            );
        }

        return false;
    }
}

// ==================================================
// PROCESS ALL IMAGES
// ==================================================

async function processImages(message, attachments) {
    let typingInterval;

    try {
        // START TYPING INDICATOR

        await message.channel.sendTyping();

        typingInterval = setInterval(() => {
            message.channel.sendTyping().catch(() => {});
        }, CONFIG.TYPING_INTERVAL);

        let allSuccessful = true;

        // PROCESS EACH IMAGE

        for (const attachment of attachments.values()) {
            const success = await processImage(
                message,
                attachment
            );

            if (!success) {
                allSuccessful = false;
            }
        }

        // DELETE ORIGINAL MESSAGE ONLY IF ALL UPLOADS SUCCEED

        if (allSuccessful) {
            try {
                await message.delete();

                console.log(
                    '[LSSD UPLOADER] Original message successfully deleted.'
                );

            } catch (error) {
                console.error(
                    '[LSSD UPLOADER] Could not delete original message:',
                    error.message
                );
            }
        } else {
            console.log(
                '[LSSD UPLOADER] Original message preserved because at least one upload failed.'
            );
        }

    } catch (error) {
        console.error(
            '[LSSD UPLOADER] Processing handler error:',
            error
        );

    } finally {
        if (typingInterval) {
            clearInterval(typingInterval);
        }
    }
}

// ==================================================
// DELETE INTERACTION
// ==================================================

async function handleDeleteInteraction(interaction) {
    if (!interaction.isButton()) return;

    if (!interaction.customId.startsWith('lssd_delete_')) {
        return;
    }

    const messageId = interaction.customId.slice(
        'lssd_delete_'.length
    );

    const deleteData = deleteStore.get(messageId);

    if (!deleteData) {
        return interaction.reply({
            content:
                'The deletion link is no longer available.',
            flags: MessageFlags.Ephemeral
        });
    }

    if (Date.now() > deleteData.expiresAt) {
        deleteStore.delete(messageId);

        return interaction.reply({
            content:
                'This deletion session has expired.',
            flags: MessageFlags.Ephemeral
        });
    }

    if (interaction.user.id !== deleteData.userId) {
        return interaction.reply({
            content:
                'Only the original uploader can access this deletion link.',
            flags: MessageFlags.Ephemeral
        });
    }

    return interaction.reply({
        content:
            'Use the button below to open ImgBB and delete your uploaded image.',

        components: [
            createDeleteLinkButton(deleteData.deleteUrl)
        ],

        flags: MessageFlags.Ephemeral
    });
}

// ==================================================
// SETUP UPLOADER
// ==================================================

function setupUploader(client) {
    if (uploaderInitialized) {
        throw new Error(
            '[LSSD UPLOADER] Already initialized.'
        );
    }

    if (!client) {
        throw new Error(
            '[LSSD UPLOADER] Discord client is required.'
        );
    }

    uploaderInitialized = true;

    // BOT READY

    client.once('ready', () => {
        console.log(
            `[LSSD UPLOADER] Connected as ${client.user.tag}`
        );

        console.log(
            `[LSSD UPLOADER] Monitoring channel: ${CONFIG.CHANNEL_ID}`
        );

        console.log(
            '[LSSD UPLOADER] Image hosting: ImgBB'
        );

        console.log(
            '[LSSD UPLOADER] System status: ONLINE'
        );
    });

    // IMAGE DETECTION

    client.on('messageCreate', async (message) => {
        try {
            if (message.author.bot) return;

            if (message.channelId !== CONFIG.CHANNEL_ID) {
                return;
            }

            if (!message.attachments.size) return;

            const images = message.attachments.filter(
                isImageAttachment
            );

            if (!images.size) return;

            await processImages(message, images);

        } catch (error) {
            console.error(
                '[LSSD UPLOADER] Message handler error:',
                error
            );
        }
    });

    // DELETE BUTTON INTERACTION

    client.on('interactionCreate', async (interaction) => {
        try {
            await handleDeleteInteraction(interaction);

        } catch (error) {
            console.error(
                '[LSSD UPLOADER] Interaction error:',
                error
            );

            if (
                interaction.isRepliable() &&
                !interaction.replied &&
                !interaction.deferred
            ) {
                await interaction.reply({
                    content:
                        'An error occurred while processing your request.',
                    flags: MessageFlags.Ephemeral
                }).catch(() => {});
            }
        }
    });

    console.log(
        '[LSSD UPLOADER] Event handlers registered.'
    );
}

// ==================================================
// DELETE STORE CLEANUP
// ==================================================

const cleanupInterval = setInterval(() => {
    const now = Date.now();

    for (const [messageId, data] of deleteStore) {
        if (now > data.expiresAt) {
            deleteStore.delete(messageId);
        }
    }
}, 60_000);

cleanupInterval.unref();

// ==================================================
// EXPORT
// ==================================================

module.exports = setupUploader;

module.exports.close = function closeUploader(callback) {
    clearInterval(cleanupInterval);

    if (server.listening) {
        return server.close(callback);
    }

    if (callback) {
        callback();
    }
};

module.exports.app = app;
module.exports.server = server;

