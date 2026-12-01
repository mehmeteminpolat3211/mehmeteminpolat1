const fs = require("fs/promises");
const path = require("path");

const DATA_DIR = path.join(__dirname, "..", "data");
const DATA_FILE = path.join(DATA_DIR, "chats.json");

const EMPTY_STORE = {
    users: [],
    chats: [],
    telegramOffset: 0
};

let writeQueue = Promise.resolve();

async function ensureStore() {
    await fs.mkdir(DATA_DIR, { recursive: true });

    try {
        await fs.access(DATA_FILE);
    } catch (error) {
        if (error.code !== "ENOENT") {
            throw error;
        }

        await fs.writeFile(
            DATA_FILE,
            JSON.stringify(EMPTY_STORE, null, 2),
            "utf8"
        );
    }
}

async function readFile() {
    await ensureStore();

    const content = await fs.readFile(DATA_FILE, "utf8");
    const store = JSON.parse(content);

    if (
        !store ||
        !Array.isArray(store.users) ||
        !Array.isArray(store.chats)
    ) {
        throw new Error("chats.json veri yapısı geçersiz.");
    }

    if (!Number.isInteger(store.telegramOffset)) {
        store.telegramOffset = 0;
    }

    return store;
}

async function readStore() {
    await writeQueue;
    return readFile();
}

function changeStore(callback) {
    const operation = writeQueue.then(async () => {
        const store = await readFile();

        const result = await callback(store);

        const temporaryFile = DATA_FILE + ".tmp";

        await fs.writeFile(
            temporaryFile,
            JSON.stringify(store, null, 2),
            "utf8"
        );

        await fs.rename(temporaryFile, DATA_FILE);

        return result;
    });

    writeQueue = operation.catch(() => {});

    return operation;
}

module.exports = {
    ensureStore,
    readStore,
    changeStore
};