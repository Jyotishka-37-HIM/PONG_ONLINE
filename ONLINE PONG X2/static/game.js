
const lobby = document.getElementById("lobby");
const game = document.getElementById("game");

const createBtn = document.getElementById("createBtn");
const joinBtn = document.getElementById("joinBtn");
const readyBtn = document.getElementById("readyBtn");
const leaveBtn = document.getElementById("leaveBtn");
const copyBtn = document.getElementById("copyBtn");

const playerName = document.getElementById("playerName");
const roomInput = document.getElementById("roomInput");
const lobbyMessage = document.getElementById("lobbyMessage");
const connectionMessage = document.getElementById("connectionMessage");

const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");

const WIDTH = 800;
const HEIGHT = 500;

let ws = null;
let playerID = null;
let currentRoom = "";
let gameState = null;
let isReady = false;
let connected = false;

const keys = {
    up: false,
    down: false
};

// -------------------------
// ROOM CREATION
// -------------------------

createBtn.addEventListener("click", async () => {
    const name = playerName.value.trim();

    if (!name) {
        lobbyMessage.textContent = "Enter your name first.";
        return;
    }

    createBtn.disabled = true;
    lobbyMessage.textContent = "Creating room...";

    try {
        const response = await fetch("/api/rooms", {
            method: "POST"
        });

        if (!response.ok) {
            throw new Error("Could not create room.");
        }

        const data = await response.json();

        await connectToRoom(data.room);

    } catch (error) {
        lobbyMessage.textContent = error.message;
    } finally {
        createBtn.disabled = false;
    }
});

// -------------------------
// JOIN ROOM
// -------------------------

joinBtn.addEventListener("click", () => {
    const code = roomInput.value.trim().toUpperCase();
    const name = playerName.value.trim();

    if (!name) {
        lobbyMessage.textContent = "Enter your name first.";
        return;
    }

    if (!/^[A-Z0-9]{6}$/.test(code)) {
        lobbyMessage.textContent = "Enter a valid 6-character room code.";
        return;
    }

    connectToRoom(code);
});

// -------------------------
// CONNECT TO SERVER
// -------------------------

function connectToRoom(code) {
    if (ws) {
        ws.close();
    }

    currentRoom = code;
    playerID = null;
    gameState = null;
    isReady = false;
    connected = false;

    lobbyMessage.textContent = "Connecting...";
    connectionMessage.textContent = "Connecting to server...";

    const protocol =
        location.protocol === "https:" ? "wss:" : "ws:";

    ws = new WebSocket(
        `${protocol}//${location.host}/ws/${code}`
    );

    ws.onopen = () => {
        connected = true;

        ws.send(JSON.stringify({
            type: "join",
            name: playerName.value.trim() || "Player"
        }));

        connectionMessage.textContent = "Connected!";
    };

    ws.onmessage = (event) => {
        const data = JSON.parse(event.data);

        if (data.type === "error") {
            lobbyMessage.textContent = data.message;
            connectionMessage.textContent = data.message;

            if (ws) ws.close();
            return;
        }

        if (data.type === "joined") {
            playerID = data.player;

            lobby.classList.add("hidden");
            game.classList.remove("hidden");

            document.getElementById("roomDisplay").textContent = code;
            document.getElementById("bigRoomCode").textContent = code;

            const shareURL = new URL(location.href);
            shareURL.search = "";
            shareURL.searchParams.set("room", code);

            history.replaceState({}, "", shareURL);

            connectionMessage.textContent =
                `You are Player ${playerID + 1}.`;
        }

        if (data.type === "state") {
            gameState = data;
            updateInterface();
        }
    };

    ws.onerror = () => {
        connectionMessage.textContent =
            "Connection error. Try again.";
    };

    ws.onclose = () => {
        connected = false;

        if (!game.classList.contains("hidden")) {
            connectionMessage.textContent =
                "Disconnected from server. Leave and rejoin.";
        }
    };
}

// -------------------------
// READY BUTTON
// -------------------------

readyBtn.addEventListener("click", () => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;

    isReady = !isReady;

    ws.send(JSON.stringify({
        type: "ready",
        ready: isReady
    }));

    readyBtn.textContent =
        isReady ? "CANCEL READY" : "I'M READY";
});

// -------------------------
// INTERFACE UPDATES
// -------------------------

function updateInterface() {
    if (!gameState) return;

    const players = gameState.players;

    for (let i = 0; i < 2; i++) {
        const player = players[i];

        document.getElementById(
            i === 0 ? "playerOne" : "playerTwo"
        ).textContent = player ? player.name : "Waiting...";

        const readyElement = document.getElementById(
            i === 0 ? "readyOne" : "readyTwo"
        );

        readyElement.textContent =
            player && player.ready ? "READY" : "NOT READY";

        readyElement.classList.toggle(
            "is-ready",
            !!(player && player.ready)
        );
    }

    const bothPlayers = players.every(p => p !== null);

    const waitingArea = document.getElementById("waitingArea");
    const gameArea = document.getElementById("gameArea");

    if (gameState.status === "waiting") {
        waitingArea.classList.remove("hidden");
        gameArea.classList.add("hidden");
        readyBtn.classList.remove("hidden");

        readyBtn.disabled = !bothPlayers;

        if (!bothPlayers) {
            readyBtn.textContent = "WAITING FOR PLAYER 2";
        } else {
            const me = players[playerID];

            isReady = me.ready;
            readyBtn.textContent =
                isReady ? "CANCEL READY" : "I'M READY";
        }
    } else {
        waitingArea.classList.add("hidden");
        readyBtn.classList.add("hidden");
        gameArea.classList.remove("hidden");
    }

    document.getElementById("scoreOne").textContent =
        gameState.scores[0];

    document.getElementById("scoreTwo").textContent =
        gameState.scores[1];

    document.getElementById("scoreNameOne").textContent =
        players[0] ? players[0].name : "PLAYER 1";

    document.getElementById("scoreNameTwo").textContent =
        players[1] ? players[1].name : "PLAYER 2";

    const message = document.getElementById("gameMessage");

    if (gameState.status === "countdown") {
        message.textContent =
            gameState.countdown > 0
                ? `STARTING IN ${gameState.countdown}...`
                : "GET READY!";
    } else if (gameState.status === "playing") {
        message.textContent = "GAME ON!";
    } else if (gameState.status === "finished") {
        const winner = players[gameState.winner];

        message.textContent =
            `${winner ? winner.name : "PLAYER"} WINS!`;
    }

    drawGame();
}

// -------------------------
// KEYBOARD CONTROLS
// -------------------------

document.addEventListener("keydown", event => {
    if (event.target.tagName === "INPUT") return;

    const key = event.key.toLowerCase();

    if (["arrowup", "arrowdown", " "].includes(key)) {
        event.preventDefault();
    }

    if (playerID === 0) {
        if (key === "w") keys.up = true;
        if (key === "s") keys.down = true;
    }

    if (playerID === 1) {
        if (key === "arrowup") keys.up = true;
        if (key === "arrowdown") keys.down = true;
    }
});

document.addEventListener("keyup", event => {
    const key = event.key.toLowerCase();

    if (playerID === 0) {
        if (key === "w") keys.up = false;
        if (key === "s") keys.down = false;
    }

    if (playerID === 1) {
        if (key === "arrowup") keys.up = false;
        if (key === "arrowdown") keys.down = false;
    }
});

window.addEventListener("blur", () => {
    keys.up = false;
    keys.down = false;
});

// Send controls regularly
setInterval(() => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;

    ws.send(JSON.stringify({
        type: "input",
        up: keys.up,
        down: keys.down
    }));
}, 50);

// -------------------------
// MOBILE CONTROLS
// -------------------------

function setupTouchButton(id, direction) {
    const button = document.getElementById(id);

    button.addEventListener("pointerdown", event => {
        event.preventDefault();
        keys[direction] = true;
        button.setPointerCapture(event.pointerId);
    });

    function release() {
        keys[direction] = false;
    }

    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("lostpointercapture", release);
}

if (playerID === null) {
    // Buttons are connected after joining through these listeners.
}

function setupMobileControls() {
    setupTouchButton("p1Up", "up");
    setupTouchButton("p1Down", "down");
    setupTouchButton("p2Up", "up");
    setupTouchButton("p2Down", "down");
}

setupMobileControls();

// -------------------------
// DRAW PONG
// -------------------------

function drawGame() {
    ctx.fillStyle = "#070c13";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // Centre line
    ctx.fillStyle = "#344354";

    for (let y = 0; y < HEIGHT; y += 30) {
        ctx.fillRect(397, y, 6, 15);
    }

    if (!gameState) return;

    const players = gameState.players;

    // Paddles
    ctx.fillStyle = "#5dffad";

    if (players[0]) {
        ctx.fillRect(
            25,
            players[0].y - 50,
            12,
            100
        );
    }

    if (players[1]) {
        ctx.fillRect(
            763,
            players[1].y - 50,
            12,
            100
        );
    }

    // Ball
    ctx.beginPath();

    ctx.arc(
        gameState.ball[0],
        gameState.ball[1],
        9,
        0,
        Math.PI * 2
    );

    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "#5dffad";
    ctx.shadowBlur = 15;
    ctx.fill();

    ctx.shadowBlur = 0;
}

// Keep the game canvas visible and responsive
function animationLoop() {
    if (gameState) {
        drawGame();
    }

    requestAnimationFrame(animationLoop);
}

animationLoop();

// -------------------------
// COPY INVITE
// -------------------------

copyBtn.addEventListener("click", async () => {
    const url = new URL(location.href);
    url.search = "";
    url.searchParams.set("room", currentRoom);

    try {
        await navigator.clipboard.writeText(url.toString());
        copyBtn.textContent = "COPIED!";

        setTimeout(() => {
            copyBtn.textContent = "COPY INVITE";
        }, 2000);
    } catch {
        connectionMessage.textContent =
            "Copy failed. Share the room code: " + currentRoom;
    }
});

// -------------------------
// LEAVE ROOM
// -------------------------

leaveBtn.addEventListener("click", () => {
    if (ws) {
        ws.close();
    }

    connected = false;
    playerID = null;
    gameState = null;
    isReady = false;

    keys.up = false;
    keys.down = false;

    lobby.classList.remove("hidden");
    game.classList.add("hidden");

    const url = new URL(location.href);
    url.search = "";
    history.replaceState({}, "", url);

    lobbyMessage.textContent = "You left the room.";
});

// -------------------------
// ROOM LINK AUTO-FILL
// -------------------------

const params = new URLSearchParams(location.search);
const inviteCode = params.get("room");

if (inviteCode) {
    roomInput.value = inviteCode.toUpperCase();
}
