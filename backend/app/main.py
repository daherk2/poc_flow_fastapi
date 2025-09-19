from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field


class FlowUpdate(BaseModel):
    """Payload used to update a flow."""

    nodes: List[Dict[str, Any]] = Field(default_factory=list)
    edges: List[Dict[str, Any]] = Field(default_factory=list)


class FlowState(FlowUpdate):
    """Full state stored for a flow."""

    flow_id: str
    updated_at: datetime


class FlowRepository:
    """In-memory storage for flows.

    For a production system this could be replaced with a database or cache.
    """

    def __init__(self) -> None:
        self._flows: Dict[str, FlowState] = {}

    def list_flows(self) -> List[FlowState]:
        return list(self._flows.values())

    def get_flow(self, flow_id: str) -> FlowState:
        if flow_id not in self._flows:
            now = datetime.utcnow()
            flow = FlowState(flow_id=flow_id, nodes=[], edges=[], updated_at=now)
            self._flows[flow_id] = flow
        return self._flows[flow_id]

    def upsert_flow(self, flow_id: str, update: FlowUpdate) -> FlowState:
        state = FlowState(
            flow_id=flow_id,
            nodes=update.nodes,
            edges=update.edges,
            updated_at=datetime.utcnow(),
        )
        self._flows[flow_id] = state
        return state


class ConnectionManager:
    """Tracks websocket connections per flow."""

    def __init__(self) -> None:
        self.active_connections: Dict[str, List[WebSocket]] = {}

    async def connect(self, flow_id: str, websocket: WebSocket) -> None:
        await websocket.accept()
        self.active_connections.setdefault(flow_id, []).append(websocket)

    def disconnect(self, flow_id: str, websocket: WebSocket) -> None:
        connections = self.active_connections.get(flow_id)
        if not connections:
            return
        if websocket in connections:
            connections.remove(websocket)
        if not connections:
            self.active_connections.pop(flow_id, None)

    async def broadcast(self, flow_id: str, message: Dict[str, Any]) -> None:
        for connection in list(self.active_connections.get(flow_id, [])):
            try:
                await connection.send_json(message)
            except Exception:
                # Drop connections that can no longer be written to
                self.disconnect(flow_id, connection)


app = FastAPI(title="Flow Builder API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

flow_repository = FlowRepository()
connection_manager = ConnectionManager()


@app.get("/health")
def health() -> Dict[str, str]:
    return {"status": "ok"}


@app.get("/flows")
def list_flows() -> List[FlowState]:
    return flow_repository.list_flows()


@app.get("/flows/{flow_id}")
def get_flow(flow_id: str) -> FlowState:
    return flow_repository.get_flow(flow_id)


@app.post("/flows/{flow_id}")
async def update_flow(flow_id: str, update: FlowUpdate) -> FlowState:
    state = flow_repository.upsert_flow(flow_id, update)
    await connection_manager.broadcast(
        flow_id,
        {
            "type": "flow_update",
            "flow": state.model_dump(),
        },
    )
    return state


@app.websocket("/ws/flows/{flow_id}")
async def flow_websocket(websocket: WebSocket, flow_id: str) -> None:
    await connection_manager.connect(flow_id, websocket)
    state = flow_repository.get_flow(flow_id)
    await websocket.send_json({"type": "flow_update", "flow": state.model_dump()})
    try:
        while True:
            message = await websocket.receive_json()
            msg_type = message.get("type")
            if msg_type == "update_flow":
                payload = message.get("flow")
                if not isinstance(payload, dict):
                    raise ValueError("Invalid payload for update_flow")
                update = FlowUpdate(**payload)
                state = flow_repository.upsert_flow(flow_id, update)
                await connection_manager.broadcast(
                    flow_id,
                    {
                        "type": "flow_update",
                        "flow": state.model_dump(),
                    },
                )
            else:
                await websocket.send_json(
                    {
                        "type": "error",
                        "message": f"Unknown message type: {msg_type}",
                    }
                )
    except WebSocketDisconnect:
        connection_manager.disconnect(flow_id, websocket)
    except Exception as exc:
        await websocket.send_json({"type": "error", "message": str(exc)})
        connection_manager.disconnect(flow_id, websocket)
        await websocket.close()
