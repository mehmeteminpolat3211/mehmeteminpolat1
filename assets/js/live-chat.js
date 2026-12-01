
(() => {
    "use strict";

    const panel = document.getElementById("liveChatPanel");
    const toggleButton = document.getElementById("liveChatToggle");
    const closeButton = document.getElementById("liveChatClose");

    const authSection = document.getElementById("chatAuth");
    const chatApplication = document.getElementById("chatApplication");

    const loginTab = document.getElementById("loginTab");
    const registerTab = document.getElementById("registerTab");

    const loginForm = document.getElementById("loginForm");
    const registerForm = document.getElementById("registerForm");
    const sendForm = document.getElementById("chatSendForm");

    const authMessage = document.getElementById("authMessage");
    const chatFeedback = document.getElementById("chatFeedback");

    const messagesContainer = document.getElementById("chatMessages");
    const messageInput = document.getElementById("chatMessageInput");

    const welcomeUsername = document.getElementById("welcomeUsername");
    const logoutButton = document.getElementById("logoutButton");

    if (
        !panel ||
        !toggleButton ||
        !closeButton ||
        !authSection ||
        !chatApplication
    ) {
        return;
    }

    const TOKEN_KEY = "mep_chat_token";
    const USER_KEY = "mep_chat_username";

    let socket = null;
    let sentMessageIds = new Set();

    function openChat() {
        panel.classList.add("open");
        panel.setAttribute("aria-hidden", "false");
        toggleButton.setAttribute("aria-expanded", "true");
    }

    function closeChat() {
        panel.classList.remove("open");
        panel.setAttribute("aria-hidden", "true");
        toggleButton.setAttribute("aria-expanded", "false");
    }

    toggleButton.addEventListener("click", () => {
        if (panel.classList.contains("open")) {
            closeChat();
        } else {
            openChat();
        }
    });

    closeButton.addEventListener("click", closeChat);

    function showLogin() {
        loginForm.classList.remove("hidden");
        registerForm.classList.add("hidden");

        loginTab.classList.add("active");
        registerTab.classList.remove("active");

        authMessage.textContent = "";
    }

    function showRegister() {
        registerForm.classList.remove("hidden");
        loginForm.classList.add("hidden");

        registerTab.classList.add("active");
        loginTab.classList.remove("active");

        authMessage.textContent = "";
    }

    loginTab.addEventListener("click", showLogin);
    registerTab.addEventListener("click", showRegister);

    function showAuthenticatedUser(username) {
        authSection.classList.add("hidden");
        chatApplication.classList.remove("hidden");

        welcomeUsername.textContent = "Merhaba, " + username;

        chatFeedback.textContent = "";
    }

    function showAuthentication() {
        authSection.classList.remove("hidden");
        chatApplication.classList.add("hidden");

        messagesContainer.replaceChildren();
        sentMessageIds.clear();

        showLogin();
    }

    function showAuthError(message) {
        authMessage.textContent = message || "Bir hata oluştu.";
    }

    function showChatError(message) {
        chatFeedback.textContent = message || "";
    }

    async function sendAuthRequest(endpoint, username, password) {
        const response = await fetch(endpoint, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                username,
                password
            })
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
            throw new Error(
                result.message || "İşlem gerçekleştirilemedi."
            );
        }

        if (!result.token || !result.user || !result.user.username) {
            throw new Error("Sunucudan geçerli oturum bilgisi alınamadı.");
        }

        return result;
    }

    function connectSocket(token) {
        if (socket) {
            socket.disconnect();
            socket = null;
        }

        if (typeof window.io !== "function") {
            showChatError("Sohbet bağlantısı yüklenemedi. Sayfayı yenileyin.");
            return;
        }

        socket = window.io({
            auth: {
                token
            }
        });

        socket.on("connect", () => {
            showChatError("");

            socket.emit("chat:history", result => {
                if (!result || !result.success) {
                    showChatError(
                        result?.message || "Mesaj geçmişi yüklenemedi."
                    );
                    return;
                }

                messagesContainer.replaceChildren();
                sentMessageIds.clear();

                if (!result.messages || result.messages.length === 0) {
                    showEmptyMessage();
                    return;
                }

                result.messages.forEach(addMessage);
            });
        });

        socket.on("chat:message", message => {
            addMessage(message);
        });

        socket.on("connect_error", error => {
            showChatError(
                error.message || "Sohbet bağlantısı kurulamadı."
            );
        });

        socket.on("disconnect", () => {
            showChatError("Bağlantı kesildi. Yeniden bağlanılıyor...");
        });
    }

    loginForm.addEventListener("submit", async event => {
        event.preventDefault();

        const username = document.getElementById("loginUsername").value.trim();
        const password = document.getElementById("loginPassword").value;

        showAuthError("Giriş yapılıyor...");

        try {
            const result = await sendAuthRequest(
                "/api/chat/login",
                username,
                password
            );

            sessionStorage.setItem(TOKEN_KEY, result.token);
            sessionStorage.setItem(USER_KEY, result.user.username);

            showAuthenticatedUser(result.user.username);
            connectSocket(result.token);

            loginForm.reset();
        } catch (error) {
            showAuthError(error.message);
        }
    });

    registerForm.addEventListener("submit", async event => {
        event.preventDefault();

        const username = document.getElementById("registerUsername").value.trim();
        const password = document.getElementById("registerPassword").value;

        showAuthError("Hesap oluşturuluyor...");

        try {
            const result = await sendAuthRequest(
                "/api/chat/register",
                username,
                password
            );

            sessionStorage.setItem(TOKEN_KEY, result.token);
            sessionStorage.setItem(USER_KEY, result.user.username);

            showAuthenticatedUser(result.user.username);
            connectSocket(result.token);

            registerForm.reset();
        } catch (error) {
            showAuthError(error.message);
        }
    });

    function showEmptyMessage() {
        const empty = document.createElement("div");

        empty.className = "live-chat-empty";
        empty.textContent = "Henüz mesaj yok. İlk mesajı sen gönder!";

        messagesContainer.appendChild(empty);
    }

    function addMessage(message) {
        if (!message || !message.id || sentMessageIds.has(message.id)) {
            return;
        }

        sentMessageIds.add(message.id);

        const empty = messagesContainer.querySelector(".live-chat-empty");

        if (empty) {
            empty.remove();
        }

        const bubble = document.createElement("div");

        bubble.className =
            "live-chat-message " +
            (message.sender === "admin" ? "admin" : "user");

        const text = document.createElement("div");
        text.textContent = String(message.text || "");

        const time = document.createElement("span");
        time.className = "live-chat-message-time";

        const date = new Date(message.createdAt);

        time.textContent = Number.isNaN(date.getTime())
            ? ""
            : date.toLocaleTimeString("tr-TR", {
                hour: "2-digit",
                minute: "2-digit"
            });

        bubble.appendChild(text);
        bubble.appendChild(time);

        messagesContainer.appendChild(bubble);
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }

    sendForm.addEventListener("submit", event => {
        event.preventDefault();

        const text = messageInput.value.trim();

        if (!text) {
            return;
        }

        if (!socket || !socket.connected) {
            showChatError("Sohbet bağlantısı henüz hazır değil.");
            return;
        }

        showChatError("");

        socket.emit("chat:send", { text }, result => {
            if (!result || !result.success) {
                showChatError(
                    result?.message || "Mesaj gönderilemedi."
                );
                return;
            }

            messageInput.value = "";
            messageInput.focus();
        });
    });

    logoutButton.addEventListener("click", () => {
        if (socket) {
            socket.disconnect();
            socket = null;
        }

        sessionStorage.removeItem(TOKEN_KEY);
        sessionStorage.removeItem(USER_KEY);

        showAuthentication();
    });

    // Önceki oturum varsa yeniden bağlan.
    const savedToken = sessionStorage.getItem(TOKEN_KEY);
    const savedUsername = sessionStorage.getItem(USER_KEY);

    if (savedToken && savedUsername) {
        showAuthenticatedUser(savedUsername);
        connectSocket(savedToken);
    }

})();
