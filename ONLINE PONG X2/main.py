
import asyncio
import json
import math
import random
import re
import secrets
import string
import time

from pathlib import Path
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

app = FastAPI()

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

WIDTH = 800
HEIGHT = 500
PADDLE_HEIGHT = 100
PADDLE_SPEED = 430
BALL_RADIUS = 9
MAX_SCORE = 10

rooms = {}


class Room:
    def __init__(self, code):
        self.code = code
        self.players = {}
        self.ball_x = WIDTH / 2
        self.ball_y = HEIGHT / 2
        self.ball_dx = random.choice([-300, 300])
        self.ball_dy = random.choice([-150, 150])
        self.scores = [0, 0]
        self.status = "waiting"
        self.countdown_end = None
        self.winner = None
        self.last_update = time.monotonic()

    def reset_ball(self, direction=None):
        self.ball_x = WIDTH / 2
        self.ball_y = HEIGHT / 2

        if direction is None:
            direction = random.choice([-1, 1])

        self.ball_dx = direction * 300
        self.ball_dy = random.uniform(-180, 180)

    def add_player(self, websocket, name):
        player_id = 0 if 0 not in [
            p["id"] for p in self.players.values()
        ] else 1

        self.players[websocket] = {
            "id": player_id,
            "name": name,
            "y": HEIGHT / 2,
            "up": False,
            "down": False,
            "ready": False
        }

        return player_id

    def get_player(self, player_id):
        for player in self.players.values():
            if player["id"] == player_id:
                return player
        return None

    def update(self, dt):
        if len(self.players) != 2:
            return

        if self.status == "waiting":
            players = list(self.players.values())

            if all(p["ready"] for p in players):
                self.status = "countdown"
                self.countdown_end = time.monotonic() + 3

            return

        if self.status == "countdown":
            if time.monotonic() >= self.countdown_end:
                self.status = "playing"
                self.last_update = time.monotonic()
            return

        if self.status != "playing":
            return

        # Move paddles
        for player in self.players.values():
            movement = 0

            if player["up"]:
                movement -= 1
            if player["down"]:
                movement += 1

            player["y"] += movement * PADDLE_SPEED * dt
            player["y"] = max(
                PADDLE_HEIGHT / 2,
                min(HEIGHT - PADDLE_HEIGHT / 2, player["y"])
            )

        # Move ball
        self.ball_x += self.ball_dx * dt
        self.ball_y += self.ball_dy * dt

        # Top/bottom collision
        if self.ball_y - BALL_RADIUS <= 0:
            self.ball_y = BALL_RADIUS
            self.ball_dy = abs(self.ball_dy)

        elif self.ball_y + BALL_RADIUS >= HEIGHT:
            self.ball_y = HEIGHT - BALL_RADIUS
            self.ball_dy = -abs(self.ball_dy)

        # Left paddle collision
        left = self.get_player(0)

        if left and self.ball_dx < 0:
            if (
                self.ball_x - BALL_RADIUS <= 35
                and self.ball_x >= 20
                and abs(self.ball_y - left["y"]) <=
                PADDLE_HEIGHT / 2 + BALL_RADIUS
            ):
                self.ball_x = 35 + BALL_RADIUS
                self.ball_dx = abs(self.ball_dx) * 1.04
                self.ball_dy += (
                    self.ball_y - left["y"]
                ) * 3

        # Right paddle collision
        right = self.get_player(1)

        if right and self.ball_dx > 0:
            if (
                self.ball_x + BALL_RADIUS >= 765
                and self.ball_x <= 780
                and abs(self.ball_y - right["y"]) <=
                PADDLE_HEIGHT / 2 + BALL_RADIUS
            ):
                self.ball_x = 765 - BALL_RADIUS
                self.ball_dx = -abs(self.ball_dx) * 1.04
                self.ball_dy += (
                    self.ball_y - right["y"]
                ) * 3

        # Limit ball speed
        speed = math.hypot(self.ball_dx, self.ball_dy)

        if speed > 750:
            factor = 750 / speed
            self.ball_dx *= factor
            self.ball_dy *= factor

        # Scoring
        if self.ball_x < -BALL_RADIUS:
            self.scores[1] += 1
            self.check_winner()
            if self.status == "playing":
                self.reset_ball(-1)

        elif self.ball_x > WIDTH + BALL_RADIUS:
            self.scores[0] += 1
            self.check_winner()
            if self.status == "playing":
                self.reset_ball(1)

    def check_winner(self):
        for i, score in enumerate(self.scores):
            if score >= MAX_SCORE:
                self.winner = i
                self.status = "finished"
                break

    def state(self):
        players = []

        for i in range(2):
            player = self.get_player(i)

            if player:
                players.append({
                    "id": i,
                    "name": player["name"],
                    "y": round(player["y"]),
                    "ready": player["ready"]
                })
            else:
                players.append(None)

        countdown = 0

        if self.status == "countdown" and self.countdown_end:
            countdown = max(
                0,
                math.ceil(self.countdown_end - time.monotonic())
            )

        return {
            "type": "state",
            "room": self.code,
            "players": players,
            "ball": [round(self.ball_x), round(self.ball_y)],
            "scores": self.scores,
            "status": self.status,
            "countdown": countdown,
            "winner": self.winner
        }


async def broadcast(room):
    if not room.players:
        return

    message = json.dumps(room.state())

    connections = list(room.players.keys())

    for ws in connections:
        try:
            await ws.send_text(message)
        except Exception:
            pass


async def game_loop(room):
    try:
        while rooms.get(room.code) is room:
            now = time.monotonic()
            dt = min(now - room.last_update, 0.05)
            room.last_update = now

            room.update(dt)
            await broadcast(room)

            await asyncio.sleep(1 / 30)

    except asyncio.CancelledError:
        pass


def generate_code():
    alphabet = string.ascii_uppercase + string.digits

    while True:
        code = "".join(secrets.choice(alphabet) for _ in range(6))

        if code not in rooms:
            return code


@app.get("/")
async def home():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/health")
async def health():
    return {"status": "online"}


@app.post("/api/rooms")
async def create_room():
    code = generate_code()
    room = Room(code)
    rooms[code] = room

    room.task = asyncio.create_task(game_loop(room))

    return {"room": code}


@app.websocket("/ws/{code}")
async def websocket_endpoint(websocket: WebSocket, code: str):
    code = code.upper()

    await websocket.accept()

    room = rooms.get(code)

    if room is None:
        await websocket.send_json({
            "type": "error",
            "message": "Room not found."
        })
        await websocket.close()
        return

    if len(room.players) >= 2:
        await websocket.send_json({
            "type": "error",
            "message": "Room is full."
        })
        await websocket.close()
        return

    if room.status == "finished":
        await websocket.send_json({
            "type": "error",
            "message": "This game has finished. Create a new room."
        })
        await websocket.close()
        return

    player_id = None

    try:
        # First message must contain player name
        first_message = await asyncio.wait_for(
            websocket.receive_json(), timeout=10
        )

        if first_message.get("type") != "join":
            await websocket.close()
            return

        name = str(first_message.get("name", "Player")).strip()
        name = re.sub(r"[^a-zA-Z0-9 _-]", "", name)[:16]
        name = name or "Player"

        player_id = room.add_player(websocket, name)

        await websocket.send_json({
            "type": "joined",
            "player": player_id,
            "room": code
        })

        await broadcast(room)

        while True:
            message = await websocket.receive_json()
            player = room.players.get(websocket)

            if player is None:
                break

            action = message.get("type")

            if action == "input":
                player["up"] = bool(message.get("up"))
                player["down"] = bool(message.get("down"))

            elif action == "ready":
                if room.status == "waiting":
                    player["ready"] = bool(message.get("ready"))

                    if not player["ready"]:
                        room.status = "waiting"
                        room.countdown_end = None

                    await broadcast(room)

    except (WebSocketDisconnect, asyncio.TimeoutError):
        pass

    except Exception as error:
        print("WebSocket error:", error)

    finally:
        if websocket in room.players:
            del room.players[websocket]

            room.status = "waiting"
            room.countdown_end = None
            room.winner = None

            for player in room.players.values():
                player["ready"] = False
                player["up"] = False
                player["down"] = False

            if not room.players:
                rooms.pop(code, None)

                if hasattr(room, "task"):
                    room.task.cancel()
            else:
                await broadcast(room)
