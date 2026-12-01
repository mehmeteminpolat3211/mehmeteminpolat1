const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { changeStore, readStore } = require("./chat-store");

const JWT_SECRET = process.env.CHAT_JWT_SECRET;

function validateConfiguration() {
    if (!JWT_SECRET || JWT_SECRET.length < 32) {
        throw new Error(
            "CHAT_JWT_SECRET en az 32 karakter olmalıdır."
        );
    }
}

function normalizeUsername(username) {
    return String(username || "").trim().toLowerCase();
}

function validateUsername(username) {
    return /^[a-z0-9_]{3,20}$/.test(username);
}

function createToken(user) {
    validateConfiguration();

    return jwt.sign(
        {
            userId: user.id,
            username: user.username
        },
        JWT_SECRET,
        {
            expiresIn: "7d",
            issuer: "mehmeteminpolat.com",
            subject: user.id
        }
    );
}

async function registerUser(username, password) {
    const normalizedUsername = normalizeUsername(username);

    if (!validateUsername(normalizedUsername)) {
        throw new Error(
            "Kullanıcı adı 3-20 karakter olmalı; yalnızca İngilizce harf, rakam ve alt çizgi kullanılabilir."
        );
    }

    if (typeof password !== "string" || password.length < 8) {
        throw new Error(
            "Şifre en az 8 karakter olmalıdır."
        );
    }

    if (password.length > 72) {
        throw new Error("Şifre en fazla 72 karakter olabilir.");
    }

    validateConfiguration();

    const passwordHash = await bcrypt.hash(password, 12);

    const user = await changeStore(store => {
        const exists = store.users.some(
            item => item.username === normalizedUsername
        );

        if (exists) {
            throw new Error("USERNAME_TAKEN");
        }

        const newUser = {
            id: require("crypto").randomUUID(),
            username: normalizedUsername,
            passwordHash,
            createdAt: new Date().toISOString()
        };

        store.users.push(newUser);

        return newUser;
    });

    return {
        token: createToken(user),
        user: {
            id: user.id,
            username: user.username
        }
    };
}

async function loginUser(username, password) {
    const normalizedUsername = normalizeUsername(username);

    if (
        !normalizedUsername ||
        typeof password !== "string" ||
        !password
    ) {
        throw new Error("Kullanıcı adı ve şifre gereklidir.");
    }

    validateConfiguration();

    const store = await readStore();

    const user = store.users.find(
        item => item.username === normalizedUsername
    );

    if (!user) {
        throw new Error("Kullanıcı adı veya şifre hatalı.");
    }

    const validPassword = await bcrypt.compare(
        password,
        user.passwordHash
    );

    if (!validPassword) {
        throw new Error("Kullanıcı adı veya şifre hatalı.");
    }

    return {
        token: createToken(user),
        user: {
            id: user.id,
            username: user.username
        }
    };
}

function verifyToken(token) {
    validateConfiguration();

    try {
        const decoded = jwt.verify(token, JWT_SECRET, {
            issuer: "mehmeteminpolat.com"
        });

        if (!decoded.userId || !decoded.username) {
            throw new Error("Geçersiz oturum.");
        }

        return {
            id: decoded.userId,
            username: decoded.username
        };
    } catch {
        throw new Error("Oturum geçersiz veya süresi dolmuş.");
    }
}

module.exports = {
    registerUser,
    loginUser,
    verifyToken
};