
const crypto = require("crypto");
const { Server } = require("socket.io");

const { verifyToken } = require("./chat-auth");
const { readStore, changeStore } = require("./chat-store");
const {
    sendTelegramMessage,
    getTelegramUpdates
} = require("./telegram");

const MAX_MESSAGE_LENGTH = 3000;
const MAX_HISTORY = 100;
const MESSAGE_COOLDOWN = 1000;

let io = null;
let telegramPolling = false;
let telegramTimer = null;

const telegramMessageMap = new Map();
const lastMessageTime = new Map();

function userRoom(userId) {
    return `user:${userId}`;
}

function cleanMessage(message) {
    if (typeof message !== "string") return "";
    return message.trim().slice(0, MAX_MESSAGE_LENGTH);
}

async function saveMessage(userId, username, text, sender) {
    const message = {
        id: crypto.randomUUID(),
        userId,
        username,
        sender,
        text,
        createdAt: new Date().toISOString()
    };

    await changeStore(store => {
        let chat = store.chats.find(item => item.userId === userId);

        if (!chat) {
            chat = {
                userId,
                username,
                messages: [],
                updatedAt: message.createdAt
            };
            store.chats.push(chat);
        }

        chat.username = username;
        chat.messages.push(message);
        chat.updatedAt = message.createdAt;

        if (chat.messages.length > 500) {
            chat.messages = chat.messages.slice(-500);
        }
    });

    return message;
}

async function sendVisitorNotification(user, message) {
    const notification = [
        "📩 YENİ CANLI SOHBET MESAJI",
        "",
        `Kullanıcı: @${user.username}`,
        `Kullanıcı ID: ${user.id}`,
        "",
        "Mesaj:",
        message.text,
        "",
        "Cevaplamak için bu mesaja Telegram üzerinden YANITLA seçeneğini kullan."
    ].join("\n");

    const telegramMessage = await sendTelegramMessage(notification);

    if (!telegramMessage || !telegramMessage.message_id) return;

    await changeStore(store => {
        const chat = store.chats.find(item => item.userId === user.id);

        if (chat) {
            const saved = chat.messages.find(
                item => item.id === message.id
            );

            if (saved) {
                saved.telegramMessageId = telegramMessage.message_id;
            }
        }
    });

    telegramMessageMap.set(
        String(telegramMessage.message_id),
        user.id
    );
}

async function deliverTelegramReply(reply) {
    const original = reply.reply_to_message;

    if (!original || !original.message_id) return;

    const originalId = String(original.message_id);
    let userId = telegramMessageMap.get(originalId);

    const store = await readStore();

    if (!userId) {
        for (const chat of store.chats) {
            const found = chat.messages.find(
                message =>
                    String(message.telegramMessageId) === originalId
            );

            if (found) {
                userId = chat.userId;
                break;
            }
        }
    }

    if (!userId) {
        console.warn("Telegram yanıtının kullanıcısı bulunamadı.");
        return;
    }

    const user = store.users.find(item => item.id === userId);

    if (!user) return;

    const text = cleanMessage(reply.text);

    if (!text) return;

    const message = await saveMessage(
        user.id,
        user.username,
        text,
        "admin"
    );

    if (io) {
        io.to(userRoom(user.id)).emit("chat:message", message);
    }
}

async function pollTelegram() {
    if (telegramPolling) return;

    if (
        !process.env.TELEGRAM_BOT_TOKEN ||
        !process.env.TELEGRAM_CHAT_ID
    ) {
        return;
    }

    telegramPolling = true;

    try {
        const store = await readStore();
        const offset = Number(store.telegramOffset) || 0;

        const updates = await getTelegramUpdates(offset);

        for (const update of updates) {
            const nextOffset = update.update_id + 1;
            const message = update.message;

            if (
                message &&
                message.text &&
                String(message.chat.id) ===
                    String(process.env.TELEGRAM_CHAT_ID) &&
                message.reply_to_message
            ) {
                await deliverTelegramReply(message);
            }

            await changeStore(data => {
                data.telegramOffset = Math.max(
                    Number(data.telegramOffset) || 0,
                    nextOffset
                );
            });
        }
    } catch (error) {
        console.error("Telegram güncelleme hatası:", error.message);
    } finally {
        telegramPolling = false;

        if (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) {
            telegramTimer = setTimeout(pollTelegram, 2000);
        }
    }
}

function initializeChatService(httpServer) {
    if (io) return io;

    io = new Server(httpServer, {
        cors: {
            origin: false
        },
        maxHttpBufferSize: 100000
    });

    io.use((socket, next) => {
        try {
            const token =
                socket.handshake.auth &&
                socket.handshake.auth.token;

            if (!token) {
                return next(new Error("Giriş yapmanız gerekiyor."));
            }

            socket.user = verifyToken(token);
            next();
        } catch (error) {
            next(new Error(error.message));
        }
    });

    io.on("connection", socket => {
        const user = socket.user;

        socket.join(userRoom(user.id));

        socket.emit("chat:connected", {
            userId: user.id,
            username: user.username
        });

        socket.on("chat:history", async callback => {
            try {
                const store = await readStore();

                const chat = store.chats.find(
                    item => item.userId === user.id
                );

                const messages = chat
                    ? chat.messages.slice(-MAX_HISTORY)
                    : [];

                if (typeof callback === "function") {
                    callback({ success: true, messages });
                }
            } catch {
                if (typeof callback === "function") {
                    callback({
                        success: false,
                        message: "Mesaj geçmişi yüklenemedi."
                    });
                }
            }
        });

        socket.on("chat:send", async (payload, callback) => {
            try {
                const text = cleanMessage(payload && payload.text);

                if (!text) {
                    throw new Error("Mesaj boş olamaz.");
                }

                const now = Date.now();
                const previous = lastMessageTime.get(user.id) || 0;

                if (now - previous < MESSAGE_COOLDOWN) {
                    throw new Error("Çok hızlı mesaj gönderiyorsunuz.");
                }

                lastMessageTime.set(user.id, now);

                const message = await saveMessage(
                    user.id,
                    user.username,
                    text,
                    "user"
                );

                io.to(userRoom(user.id)).emit("chat:message", message);

                try {
                    await sendVisitorNotification(user, message);
                } catch (error) {
                    console.error(
                        "Telegram bildirim hatası:",
                        error.message
                    );
                }

                if (typeof callback === "function") {
                    callback({ success: true, message });
                }
            } catch (error) {
                if (typeof callback === "function") {
                    callback({
                        success: false,
                        message: error.message
                    });
                }
            }
        });

        socket.on("disconnect", () => {
            if (!io || !io.sockets.adapter.rooms.has(userRoom(user.id))) {
                lastMessageTime.delete(user.id);
            }
        });
    });

    console.log("Canlı sohbet servisi başlatıldı.");

    pollTelegram();

    return io;
}

module.exports = {
    initializeChatService
};
