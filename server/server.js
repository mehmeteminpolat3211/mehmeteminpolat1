require("dotenv").config();

const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const fs = require("fs/promises");
const path = require("path");
const http = require("http");

const {
    sendTelegramMessage
} = require("./telegram");

const {
    registerUser,
    loginUser
} = require("./chat-auth");

const {
    initializeChatService
} = require("./chat-service");

const app = express();
const server = http.createServer(app);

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
            imgSrc: ["'self'", "data:", "https:"],
            connectSrc: ["'self'", "ws:", "wss:"],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
            frameAncestors: ["'none'"]
        }
    }
}));

app.use(express.json({ limit: "20kb" }));
app.use(express.urlencoded({ extended: true, limit: "20kb" }));

// HTML uzantısını kaldır.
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

// Sunucu ve özel veri klasörlerini dışarıya kapat.
app.use(["/data", "/server"], (req, res) => {
    res.status(404).send("Sayfa bulunamadı.");
});

// Gizli ve proje yapılandırma dosyalarını yayınlama.
app.use((req, res, next) => {
    const blockedFiles = [
        "/.env",
        "/.git",
        "/package.json",
        "/package-lock.json",
        "/.gitignore"
    ];

    if (
        blockedFiles.some(file =>
            req.path.toLowerCase() === file ||
            req.path.toLowerCase().startsWith(file + "/")
        )
    ) {
        return res.status(404).send("Sayfa bulunamadı.");
    }

    next();
});

// Statik dosyalar.
app.use(express.static(ROOT_DIR, {
    dotfiles: "deny",
    index: false
}));

// İletişim formu sınırı.
const contactLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
        message: "Çok fazla mesaj gönderdiniz. Daha sonra tekrar deneyin."
    }
});

// Kullanıcı kayıt ve giriş sınırı.
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
        message: "Çok fazla deneme yaptınız. Daha sonra tekrar deneyin."
    }
});

function clean(value) {
    return String(value || "").trim();
}

// İletişim mesajlarını kaydet.
async function saveMessage(message) {
    await fs.mkdir(path.dirname(DATA_FILE), {
        recursive: true
    });

    let messages = [];

    try {
        const content = await fs.readFile(DATA_FILE, "utf8");
        messages = JSON.parse(content);

        if (!Array.isArray(messages)) {
            throw new Error("Mesaj kayıt dosyası geçersiz.");
        }
    } catch (error) {
        if (error.code !== "ENOENT") {
            throw error;
        }
    }

    messages.push(message);

    const temporaryFile = DATA_FILE + ".tmp";

    await fs.writeFile(
        temporaryFile,
        JSON.stringify(messages, null, 2),
        "utf8"
    );

    await fs.rename(temporaryFile, DATA_FILE);
}

// Son mesajı güncelle.
async function updateLastMessage(record) {
    const content = await fs.readFile(DATA_FILE, "utf8");
    const messages = JSON.parse(content);

    const index = messages.findIndex(
        item => item.id === record.id
    );

    if (index !== -1) {
        messages[index] = record;

        const temporaryFile = DATA_FILE + ".tmp";

        await fs.writeFile(
            temporaryFile,
            JSON.stringify(messages, null, 2),
            "utf8"
        );

        await fs.rename(temporaryFile, DATA_FILE);
    }
}

// Kullanıcı kaydı.
app.post("/api/chat/register", authLimiter, async (req, res) => {
    try {
        const { username, password } = req.body || {};

        const result = await registerUser(username, password);

        return res.status(201).json({
            success: true,
            message: "Hesabınız oluşturuldu.",
            ...result
        });
    } catch (error) {
        const duplicate = error.message === "USERNAME_TAKEN";

        return res.status(duplicate ? 409 : 400).json({
            success: false,
            message: duplicate
                ? "Bu kullanıcı adı zaten kullanılıyor."
                : error.message
        });
    }
});

// Kullanıcı girişi.
app.post("/api/chat/login", authLimiter, async (req, res) => {
    try {
        const { username, password } = req.body || {};

        const result = await loginUser(username, password);

        return res.json({
            success: true,
            message: "Giriş başarılı.",
            ...result
        });
    } catch (error) {
        return res.status(401).json({
            success: false,
            message: error.message
        });
    }
});

// İletişim formu.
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
                message: "Girilen bilgiler çok uzun."
            });
        }

        const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

        if (!emailPattern.test(form.email)) {
            return res.status(400).json({
                message: "Geçerli bir e-posta girin."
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
            id: require("crypto").randomUUID(),
            ...form,
            createdAt: new Date().toISOString(),
            telegramSent: false
        };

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
                ? "Mesajınız başarıyla gönderildi."
                : "Mesajınız kaydedildi ancak Telegram bildirimi gönderilemedi."
        });
    } catch (error) {
        console.error("İletişim formu hatası:", error.message);

        return res.status(500).json({
            message: "Sunucu hatası oluştu."
        });
    }
});

// API sağlık kontrolü.
app.get("/api/health", (req, res) => {
    res.json({
        status: "online",
        application: "Mehmet Emin Polat Web Sitesi",
        liveChat: "enabled"
    });
});

// Ana sayfa.
app.get("/", (req, res) => {
    res.sendFile(path.join(ROOT_DIR, "index.html"));
});

// Uzantısız HTML sayfaları.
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

// Bulunamayan sayfalar.
app.use((req, res) => {
    res.status(404).send("Sayfa bulunamadı.");
});

// Hata yakalama.
app.use((error, req, res, next) => {
    console.error("Sunucu hatası:", error.message);

    if (res.headersSent) {
        return next(error);
    }

    res.status(500).json({
        success: false,
        message: "Sunucu hatası oluştu."
    });
});

// Canlı sohbet servisini başlat.
initializeChatService(server);

server.listen(PORT, () => {
    console.log("-----------------------------------");
    console.log("MEHMET EMİN POLAT WEB SİTESİ");
    console.log(`Sunucu: http://localhost:${PORT}`);
    console.log("Telegram iletişim sistemi hazır.");
    console.log("Socket.IO canlı sohbet sistemi hazır.");
    console.log("Uzantısız URL sistemi hazır.");
    console.log("-----------------------------------");
});