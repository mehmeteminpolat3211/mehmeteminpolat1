require("dotenv").config();

const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const fs = require("fs/promises");
const path = require("path");

const { sendTelegramMessage } = require("./telegram");

const app = express();
const PORT = process.env.PORT || 3000;

const ROOT_DIR = path.join(__dirname, "..");
const DATA_FILE = path.join(ROOT_DIR, "data", "messages.json");

app.disable("x-powered-by");

app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", "data:"],
            connectSrc: ["'self'"],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
            frameAncestors: ["'none'"]
        }
    }
}));

app.use(express.json({ limit: "20kb" }));

// .html uzantılı adresleri uzantısız adrese yönlendir.
app.use((req, res, next) => {
    if (
        (req.method === "GET" || req.method === "HEAD") &&
        req.path.toLowerCase().endsWith(".html")
    ) {
        let newPath = req.path.slice(0, -5);

        if (newPath.toLowerCase() === "/index") {
            newPath = "/";
        }

        return res.redirect(
            301,
            newPath + req.originalUrl.slice(req.path.length)
        );
    }

    next();
});

// Özel veri ve sunucu dosyalarına web erişimini engelle.
app.use(["/data", "/server"], (req, res) => {
    res.status(404).send("Sayfa bulunamadı.");
});

// Statik dosyalar
app.use(express.static(ROOT_DIR));

const contactLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
        message: "Çok fazla mesaj gönderdiniz. Lütfen daha sonra tekrar deneyin."
    }
});

function clean(value) {
    return String(value || "").trim();
}

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

async function saveMessage(message) {
    await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });

    let messages = [];

    try {
        const content = await fs.readFile(DATA_FILE, "utf8");
        messages = JSON.parse(content);

        if (!Array.isArray(messages)) {
            messages = [];
        }
    } catch (error) {
        if (error.code !== "ENOENT") {
            throw error;
        }
    }

    messages.push(message);

    await fs.writeFile(
        DATA_FILE,
        JSON.stringify(messages, null, 2),
        "utf8"
    );
}

async function updateLastMessage(record) {
    const content = await fs.readFile(DATA_FILE, "utf8");
    const messages = JSON.parse(content);

    const index = messages.findIndex(item => item.id === record.id);

    if (index !== -1) {
        messages[index] = record;

        await fs.writeFile(
            DATA_FILE,
            JSON.stringify(messages, null, 2),
            "utf8"
        );
    }
}

app.post("/api/contact", contactLimiter, async (req, res) => {
    try {
        const {
            name,
            email,
            phone,
            subject,
            title,
            message,
            website
        } = req.body || {};

        if (website) {
            return res.status(400).json({
                message: "Form gönderilemedi."
            });
        }

        const form = {
            name: clean(name),
            email: clean(email),
            phone: clean(phone),
            subject: clean(subject),
            title: clean(title),
            message: clean(message)
        };

        if (
            !form.name ||
            !form.email ||
            !form.subject ||
            !form.title ||
            !form.message
        ) {
            return res.status(400).json({
                message: "Lütfen zorunlu alanları doldurun."
            });
        }

        if (
            form.name.length > 100 ||
            form.email.length > 254 ||
            form.phone.length > 25 ||
            form.title.length > 150 ||
            form.message.length > 5000
        ) {
            return res.status(400).json({
                message: "Girilen bilgiler izin verilen uzunluğu aşıyor."
            });
        }

        const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

        if (!emailPattern.test(form.email)) {
            return res.status(400).json({
                message: "Geçerli bir e-posta adresi girin."
            });
        }

        const allowedSubjects = [
            "Genel iletişim",
            "İş teklifi",
            "Proje teklifi",
            "İş birliği",
            "Sponsorluk",
            "Diğer"
        ];

        if (!allowedSubjects.includes(form.subject)) {
            return res.status(400).json({
                message: "Geçersiz mesaj konusu."
            });
        }

        const record = {
            id: Date.now().toString(),
            ...form,
            createdAt: new Date().toISOString(),
            telegramSent: false
        };

        // Önce mesajı kaydet.
        await saveMessage(record);

        const telegramText = [
            "📩 YENİ WEB SİTESİ MESAJI",
            "",
            `👤 Ad Soyad: ${form.name}`,
            `📧 E-posta: ${form.email}`,
            `📱 Telefon: ${form.phone || "Belirtilmedi"}`,
            `📌 Konu: ${form.subject}`,
            `📝 Başlık: ${form.title}`,
            "",
            "MESAJ:",
            form.message,
            "",
            `📅 Tarih: ${record.createdAt}`
        ].join("\n");

        try {
            await sendTelegramMessage(telegramText);

            record.telegramSent = true;
            await updateLastMessage(record);

        } catch (telegramError) {
            console.error(
                "Telegram gönderim hatası:",
                telegramError.message
            );
        }

        return res.status(200).json({
            success: true,
            message: record.telegramSent
                ? "Mesajınız başarıyla gönderildi. Teşekkür ederiz."
                : "Mesajınız kaydedildi ancak Telegram bildirimi gönderilemedi."
        });

    } catch (error) {
        console.error("İletişim formu hatası:", error.message);

        return res.status(500).json({
            message: "Sunucu hatası oluştu. Lütfen tekrar deneyin."
        });
    }
});

// API sağlık kontrolü
app.get("/api/health", (req, res) => {
    res.json({
        status: "online",
        application: "Mehmet Emin Polat Web Sitesi"
    });
});

// Ana sayfa
app.get("/", (req, res) => {
    res.sendFile(path.join(ROOT_DIR, "index.html"));
});

// Uzantısız HTML sayfaları
app.get("/:page", async (req, res, next) => {
    const page = req.params.page;

    if (!/^[a-zA-Z0-9_-]+$/.test(page)) {
        return next();
    }

    const filePath = path.join(ROOT_DIR, page + ".html");

    try {
        const stat = await fs.stat(filePath);

        if (!stat.isFile()) {
            return next();
        }

        return res.sendFile(filePath);

    } catch (error) {
        if (error.code === "ENOENT") {
            return next();
        }

        console.error("Sayfa açma hatası:", error.message);
        return res.status(500).send("Sunucu hatası.");
    }
});

// Bulunamayan sayfalar
app.use((req, res) => {
    res.status(404).send("Sayfa bulunamadı.");
});

app.listen(PORT, () => {
    console.log("-----------------------------------");
    console.log("MEHMET EMİN POLAT WEB SİTESİ");
    console.log(`Sunucu: http://localhost:${PORT}`);
    console.log("Telegram iletişim sistemi hazır.");
    console.log("Uzantısız URL sistemi hazır.");
    console.log("-----------------------------------");
});