const https = require("https");

function sendTelegramMessage(message) {
    return new Promise((resolve, reject) => {
        const token = process.env.TELEGRAM_BOT_TOKEN;
        const chatId = process.env.TELEGRAM_CHAT_ID;

        if (!token || !chatId) {
            return reject(new Error("Telegram ayarları eksik."));
        }

        const payload = JSON.stringify({
            chat_id: chatId,
            text: message,
            disable_web_page_preview: true
        });

        const options = {
            hostname: "api.telegram.org",
            path: `/bot${token}/sendMessage`,
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(payload)
            },
            timeout: 15000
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
                    return reject(new Error("Telegram yanıtı okunamadı."));
                }

                if (response.statusCode !== 200 || !result.ok) {
                    return reject(new Error("Telegram mesajı gönderilemedi."));
                }

                resolve(result);
            });
        });

        request.on("timeout", () => {
            request.destroy(new Error("Telegram bağlantısı zaman aşımına uğradı."));
        });

        request.on("error", reject);
        request.write(payload);
        request.end();
    });
}

module.exports = { sendTelegramMessage };