"""Native ASGI WebSocket ConnectionManager for /ws/heartbeats."""

import asyncio


class ConnectionManager:
    def __init__(self):
        self.active_connections: list = []

    def connect(self, send):
        self.active_connections.append(send)

    def disconnect(self, send):
        if send in self.active_connections:
            self.active_connections.remove(send)

    async def broadcast(self, message: str):
        for send in list(self.active_connections):
            try:
                await send({"type": "websocket.send", "text": message})
            except Exception:
                self.disconnect(send)


manager = ConnectionManager()


async def websocket_heartbeats_app(scope, receive, send):
    msg = await receive()
    if msg["type"] != "websocket.connect":
        return
    await send({"type": "websocket.accept"})
    manager.connect(send)
    try:
        while True:
            event = await receive()
            if event["type"] == "websocket.disconnect":
                break
    except asyncio.CancelledError:
        pass
    finally:
        manager.disconnect(send)
