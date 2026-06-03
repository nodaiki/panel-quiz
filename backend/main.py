from __future__ import annotations

import os
from typing import Any
from uuid import uuid4

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware


app = FastAPI(title="Panel Quiz 25 API")

local_origins = ["http://localhost:5173", "http://127.0.0.1:5173"]
frontend_origins = [
    origin.strip()
    for origin in os.getenv("FRONTEND_ORIGINS", "").split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=local_origins + frontend_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ConnectionManager:
    def __init__(self) -> None:
        self.active_connections: list[WebSocket] = []

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket) -> None:
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)

    async def broadcast(self, message: dict[str, Any]) -> None:
        stale_connections: list[WebSocket] = []
        for connection in self.active_connections:
            try:
                await connection.send_json(message)
            except RuntimeError:
                stale_connections.append(connection)

        for connection in stale_connections:
            self.disconnect(connection)


manager = ConnectionManager()


# MVP state lives in memory. This can later be replaced by a repository/service layer.
users: dict[str, dict[str, str]] = {}
socket_users: dict[WebSocket, str] = {}
buzz_order: list[str] = []
rest_users: set[str] = set()
panel_owners: list[str | None] = [None for _ in range(25)]
attack_chance = False
last_result: dict[str, str | None] = {
    "type": None,
    "nickname": None,
    "group": None,
    "message": None,
}

BOARD_SIZE = 5
DIRECTIONS = [
    (-1, -1),
    (-1, 0),
    (-1, 1),
    (0, -1),
    (0, 1),
    (1, -1),
    (1, 0),
    (1, 1),
]


def normalize_text(raw_value: Any, max_length: int = 24) -> str:
    return str(raw_value or "").strip()[:max_length]


def get_user_by_nickname(nickname: str) -> dict[str, str] | None:
    for user in users.values():
        if user["nickname"] == nickname:
            return user
    return None


def group_for_nickname(nickname: str) -> str | None:
    user = get_user_by_nickname(nickname)
    return user["group"] if user else None


def known_groups() -> list[str]:
    groups = {user["group"] for user in users.values()}
    groups.update(owner for owner in panel_owners if owner)
    return sorted(groups)


def group_scores() -> dict[str, int]:
    scores = {group: 0 for group in known_groups()}
    for owner in panel_owners:
        if owner:
            scores[owner] = scores.get(owner, 0) + 1
    return scores


def remove_from_buzz_order(nickname: str) -> None:
    if nickname in buzz_order:
        buzz_order.remove(nickname)


def panel_index(row: int, col: int) -> int:
    return row * BOARD_SIZE + col


def is_inside_board(row: int, col: int) -> bool:
    return 0 <= row < BOARD_SIZE and 0 <= col < BOARD_SIZE


def apply_othello_captures(start_index: int, owner: str) -> list[int]:
    start_row, start_col = divmod(start_index, BOARD_SIZE)
    captured_indexes: list[int] = []

    for row_step, col_step in DIRECTIONS:
        row = start_row + row_step
        col = start_col + col_step
        line: list[int] = []

        while is_inside_board(row, col):
            current_index = panel_index(row, col)
            current_owner = panel_owners[current_index]

            if current_owner is None:
                line.clear()
                break

            if current_owner == owner:
                break

            line.append(current_index)
            row += row_step
            col += col_step
        else:
            line.clear()

        if not is_inside_board(row, col) or panel_owners[panel_index(row, col)] != owner:
            line.clear()

        captured_indexes.extend(line)

    for captured_index in captured_indexes:
        panel_owners[captured_index] = owner

    return captured_indexes


def build_state() -> dict[str, Any]:
    return {
        "type": "state",
        "users": list(users.values()),
        "groups": known_groups(),
        "scores": group_scores(),
        "buzzOrder": buzz_order,
        "restUsers": sorted(rest_users),
        "panels": panel_owners,
        "attackChance": attack_chance,
        "lastResult": last_result,
    }


async def broadcast_state() -> None:
    await manager.broadcast(build_state())


async def send_error(websocket: WebSocket, message: str) -> None:
    await websocket.send_json({"type": "error", "message": message})


async def broadcast_result() -> None:
    await manager.broadcast(
        {
            "type": "result",
            "resultType": last_result["type"],
            "nickname": last_result["nickname"],
            "group": last_result["group"],
            "message": last_result["message"],
        }
    )


@app.get("/")
def read_root() -> dict[str, str]:
    return {"message": "Panel Quiz 25 API is running"}


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    global attack_chance

    await manager.connect(websocket)
    await websocket.send_json(build_state())

    try:
        while True:
            data = await websocket.receive_json()
            event_type = data.get("type")

            if event_type == "join":
                nickname = normalize_text(data.get("nickname"))
                group = normalize_text(data.get("group")) or "未所属"
                if not nickname:
                    await send_error(websocket, "ニックネームを入力してください。")
                    continue

                user_id = socket_users.get(websocket) or str(uuid4())
                socket_users[websocket] = user_id
                users[user_id] = {"id": user_id, "nickname": nickname, "group": group}
                await broadcast_state()

            elif event_type == "buzz":
                nickname = normalize_text(data.get("nickname"))
                if not nickname:
                    await send_error(websocket, "参加してから早押ししてください。")
                    continue
                if nickname in rest_users:
                    await send_error(websocket, f"{nickname} さんは1問休み中です。")
                    continue
                if nickname not in buzz_order:
                    buzz_order.append(nickname)
                await manager.broadcast({"type": "buzz_order", "order": buzz_order})
                await broadcast_state()

            elif event_type == "reset_buzz":
                buzz_order.clear()
                last_result.update({"type": None, "nickname": None, "group": None, "message": None})
                await manager.broadcast({"type": "buzz_order", "order": buzz_order})
                await broadcast_state()

            elif event_type == "correct":
                nickname = normalize_text(data.get("nickname")) or (buzz_order[0] if buzz_order else "")
                group = group_for_nickname(nickname) if nickname else None
                if nickname and group:
                    message = f"{nickname} さんが正解です。{group} にパネル獲得権が移りました。"
                elif nickname:
                    message = f"{nickname} さんが正解です。"
                else:
                    message = "正解です。"

                last_result.update(
                    {
                        "type": "correct",
                        "nickname": nickname or None,
                        "group": group,
                        "message": message,
                    }
                )
                if nickname:
                    remove_from_buzz_order(nickname)
                await manager.broadcast({"type": "buzz_order", "order": buzz_order})
                await broadcast_result()
                await broadcast_state()

            elif event_type == "incorrect":
                nickname = normalize_text(data.get("nickname")) or (buzz_order[0] if buzz_order else "")
                group = group_for_nickname(nickname) if nickname else None
                if nickname:
                    rest_users.add(nickname)
                last_result.update(
                    {
                        "type": "incorrect",
                        "nickname": nickname or None,
                        "group": group,
                        "message": f"{nickname} さんは不正解です。1問休みになります。" if nickname else "不正解です。",
                    }
                )
                if nickname:
                    remove_from_buzz_order(nickname)
                await manager.broadcast({"type": "buzz_order", "order": buzz_order})
                await broadcast_result()
                await broadcast_state()

            elif event_type == "next_question":
                buzz_order.clear()
                rest_users.clear()
                last_result.update({"type": None, "nickname": None, "group": None, "message": None})
                await manager.broadcast({"type": "buzz_order", "order": buzz_order})
                await broadcast_state()

            elif event_type == "set_panel_owner":
                panel_index = int(data.get("panelIndex", -1))
                owner = normalize_text(data.get("owner")) or None
                if panel_index < 0 or panel_index >= len(panel_owners):
                    await send_error(websocket, "パネル番号が不正です。")
                    continue
                if panel_owners[panel_index] and owner and panel_owners[panel_index] != owner and not attack_chance:
                    await send_error(websocket, "アタックチャンスOFFでは獲得済みパネルを奪えません。")
                    continue
                panel_owners[panel_index] = owner
                if owner:
                    apply_othello_captures(panel_index, owner)
                await broadcast_state()

            elif event_type == "toggle_attack_chance":
                attack_chance = bool(data.get("enabled"))
                await broadcast_state()

            elif event_type == "set_rest_user":
                nickname = normalize_text(data.get("nickname"))
                resting = bool(data.get("resting", True))
                if not nickname:
                    await send_error(websocket, "1問休みにするニックネームを入力してください。")
                    continue
                if resting:
                    rest_users.add(nickname)
                else:
                    rest_users.discard(nickname)
                await broadcast_state()

            else:
                await send_error(websocket, "未対応のイベントです。")

    except WebSocketDisconnect:
        user_id = socket_users.pop(websocket, None)
        if user_id:
            users.pop(user_id, None)
        manager.disconnect(websocket)
        await broadcast_state()
