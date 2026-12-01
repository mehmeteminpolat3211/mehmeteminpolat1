const https = require("https");

const TELEGRAM_API = "api.telegram.org";

function telegramRequest(method, data = {}) {
    return new Promise((resolve, reject) => {
        const token = process.env.TELEGRAM_BOT_TOKEN;

        if (!token) {
            return reject(new Error("TELEGRAM_BOT_TOKEN ayarlanmamış."));
        }

        const payload = JSON.stringify(data);

        const options = {
            hostname: TELEGRAM_API,
            path: `/bot${token}/${method}`,
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(payload)
            },
            timeout: method === "getUpdates" ? 35000 : 15000
        };

        const request = https.request(options, response => {
            let body = "";

            response.setEncoding("utf8");

            response.on("data", chunk => {
                body += chunk;
            });

            response.on("end", () => {
                let result;

                try {
                    result = JSON.parse(body);
                } catch {
                    return reject(
                        new Error("Telegram yanıtı okunamadı.")
                    );
                }

                if (response.statusCode !== 200 || !result.ok) {
                    return reject(
                        new Error(
                            result.description ||
                            "Telegram API isteği başarısız."
                        )
                    );
                }

                resolve(result.result);
            });
        });

        request.on("timeout", () => {
            request.destroy(
                new Error("Telegram bağlantısı zaman aşımına uğradı.")
            );
        });

        request.on("error", reject);

        request.write(payload);
        request.end();
    });
}

/**
 * Telegram'a mesaj gönderir.
 * replyToMessageId verilirse Telegram mesajına yanıt olarak gönderir.
 */
async function sendTelegramMessage(message, replyToMessageId = null) {
    const chatId = process.env.TELEGRAM_CHAT_ID;

    if (!chatId) {
        throw new Error("TELEGRAM_CHAT_ID ayarlanmamış.");
    }

    const data = {
        chat_id: chatId,
        text: String(message),
        disable_web_page_preview: true
    };

    if (replyToMessageId) {
        data.reply_to_message_id = Number(replyToMessageId);
        data.allow_sending_without_reply = true;
    }

    return telegramRequest("sendMessage", data);
}

/**
 * Telegram botundan bekleyen güncellemeleri alır.
 * offset, daha önce işlenen güncellemelerin tekrar alınmasını önler.
 */
async function getTelegramUpdates(offset = 0) {
    return telegramRequest("getUpdates", {
        offset: Number(offset),
        timeout: 25,
        allowed_updates: ["message"]
    });
}

module.exports = {
    sendTelegramMessage,
    getTelegramUpdates
};