"""
Low-Cost Mobile-Based Autonomous Navigation System
FastAPI Backend — main.py

Endpoints:
  GET  /             → Health check
  GET  /status       → System & sensor health
  GET  /devices      → All active device states
  POST /ingest       → Accept raw sensor packet from a device
  GET  /predict/{id} → Trajectory prediction for a device
  GET  /alerts       → Active collision alerts
  WS   /stream       → WebSocket — push fused state + alerts every 100 ms
"""

import asyncio
import json
import time
import uuid
from contextlib import asynccontextmanager
from dataclasses import asdict
from typing import Dict, List, Optional

import numpy as np
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from fusion_engine import EKFNavigationFilter, FusedState, SensorPacket
from navigation import (
    CollisionDetector,
    predict_trajectory,
    TrajectoryPoint,
    BLEBeacon,
    trilaterate_ble,
)

# ─────────────────────────────────────────────────────────────────────────────
# Application state (in-memory; replace with Redis for production)
# ─────────────────────────────────────────────────────────────────────────────

ekf_filters: Dict[str, EKFNavigationFilter] = {}
device_states: Dict[str, FusedState] = {}
device_names: Dict[str, str] = {}
collision_detector = CollisionDetector()
ws_clients: List[WebSocket] = []
system_start_time = time.time()

# Simulated BLE beacon map (would come from DB in production)
BLE_BEACONS: List[BLEBeacon] = [
    BLEBeacon("beacon_01", 12.97194, 77.59369, ref_rssi=-45.0),
    BLEBeacon("beacon_02", 12.97200, 77.59390, ref_rssi=-45.0),
    BLEBeacon("beacon_03", 12.97180, 77.59410, ref_rssi=-45.0),
    BLEBeacon("beacon_04", 12.97210, 77.59380, ref_rssi=-45.0),
]

# ─────────────────────────────────────────────────────────────────────────────
# Lifespan — background broadcast task
# ─────────────────────────────────────────────────────────────────────────────

async def broadcast_loop():
    """Push system snapshot to all connected WebSocket clients every 100 ms."""
    while True:
        await asyncio.sleep(0.1)
        if not ws_clients or not device_states:
            continue
        alerts = collision_detector.check(device_states)
        payload = {
            "type": "update",
            "ts": time.time(),
            "devices": {
                did: asdict(s) for did, s in device_states.items()
            },
            "alerts": [asdict(a) for a in alerts],
        }
        dead: List[WebSocket] = []
        for ws in ws_clients:
            try:
                await ws.send_text(json.dumps(payload))
            except Exception:
                dead.append(ws)
        for ws in dead:
            ws_clients.remove(ws)


@asynccontextmanager
async def lifespan(app: FastAPI):
    task = asyncio.create_task(broadcast_loop())
    yield
    task.cancel()


# ─────────────────────────────────────────────────────────────────────────────
# App
# ─────────────────────────────────────────────────────────────────────────────

app = FastAPI(
    title="Mobile Autonomous Navigation API",
    description="EKF sensor fusion, path prediction, collision detection, BLE indoor nav",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ─────────────────────────────────────────────────────────────────────────────
# Pydantic schemas
# ─────────────────────────────────────────────────────────────────────────────

class SensorPayload(BaseModel):
    device_id: Optional[str] = None
    device_name: Optional[str] = "Device"
    acc: List[float] = Field(..., min_length=3, max_length=3)
    gyro: List[float] = Field(..., min_length=3, max_length=3)
    mag: List[float] = Field(..., min_length=3, max_length=3)
    gps: List[float] = Field(..., min_length=2, max_length=2)
    baro: float
    ble_rssi: List[float] = []
    timestamp: Optional[float] = None


class PredictResponse(BaseModel):
    device_id: str
    horizon_sec: float
    trajectory: list


# ─────────────────────────────────────────────────────────────────────────────
# Endpoints
# ─────────────────────────────────────────────────────────────────────────────

@app.get("/")
async def root():
    return {
        "service": "Mobile Autonomous Navigation",
        "status": "running",
        "uptime_sec": round(time.time() - system_start_time, 1),
        "active_devices": len(device_states),
    }


@app.get("/status")
async def get_status():
    """System health — per-device sensor status."""
    health = {}
    for did, state in device_states.items():
        health[did] = {
            "name": device_names.get(did, did),
            "mode": state.mode,
            "gps_accuracy_m": state.gps_accuracy,
            "sensors": state.sensor_health,
            "last_update_sec_ago": round(time.time() - state.timestamp, 2),
        }
    return {
        "system": "OK",
        "uptime_sec": round(time.time() - system_start_time, 1),
        "active_devices": len(device_states),
        "devices": health,
    }


@app.post("/ingest")
async def ingest_sensor_data(payload: SensorPayload):
    """
    Receive a raw sensor packet, run EKF fusion, store state.
    If GPS accuracy is low, switch to BLE trilateration.
    """
    device_id = payload.device_id or str(uuid.uuid4())
    device_names[device_id] = payload.device_name or device_id

    # Ensure a filter exists per device
    if device_id not in ekf_filters:
        ekf_filters[device_id] = EKFNavigationFilter()

    packet = SensorPacket(
        acc=payload.acc,
        gyro=payload.gyro,
        mag=payload.mag,
        gps=payload.gps,
        baro=payload.baro,
        ble_rssi=payload.ble_rssi,
        timestamp=payload.timestamp or time.time(),
    )

    fused = ekf_filters[device_id].update(packet)

    # ── BLE indoor fallback ──────────────────────────────────────────────────
    if fused.mode == "INDOOR_BLE" and len(payload.ble_rssi) >= 3:
        ble_result = trilaterate_ble(
            BLE_BEACONS[: len(payload.ble_rssi)], payload.ble_rssi
        )
        if ble_result:
            fused.lat, fused.lon = ble_result
            fused.mode = "INDOOR_BLE"

    device_states[device_id] = fused

    return {
        "device_id": device_id,
        "fused": asdict(fused),
    }


@app.get("/devices")
async def get_all_devices():
    """Return current fused state for all active devices."""
    return {
        did: {**asdict(s), "name": device_names.get(did, did)}
        for did, s in device_states.items()
    }


@app.get("/predict/{device_id}")
async def predict_path(device_id: str, horizon: float = 5.0, steps: int = 10):
    """
    Predict trajectory for a device `horizon` seconds into the future.
    Query params:
      - horizon: prediction horizon in seconds (1-10)
      - steps: number of waypoints
    """
    if device_id not in device_states:
        raise HTTPException(status_code=404, detail=f"Device '{device_id}' not found")
    if not (1.0 <= horizon <= 10.0):
        raise HTTPException(status_code=400, detail="horizon must be between 1 and 10 seconds")

    state = device_states[device_id]
    traj = predict_trajectory(state, horizon_sec=horizon, steps=steps)
    return {
        "device_id": device_id,
        "current": asdict(state),
        "horizon_sec": horizon,
        "trajectory": [asdict(p) for p in traj],
    }


@app.get("/alerts")
async def get_alerts():
    """Return all active collision alerts."""
    alerts = collision_detector.check(device_states)
    return {
        "count": len(alerts),
        "alerts": [asdict(a) for a in alerts],
    }


# ─────────────────────────────────────────────────────────────────────────────
# WebSocket — real-time stream
# ─────────────────────────────────────────────────────────────────────────────

@app.websocket("/stream")
async def websocket_stream(websocket: WebSocket):
    """
    WebSocket endpoint.
    On connect: sends current snapshot immediately.
    Then: receives updates every 100 ms via broadcast_loop().
    Client may also send JSON packets for ingestion:
      { "type": "ingest", "payload": <SensorPayload> }
    """
    await websocket.accept()
    ws_clients.append(websocket)

    # Send immediate snapshot
    if device_states:
        await websocket.send_text(json.dumps({
            "type": "snapshot",
            "ts": time.time(),
            "devices": {did: asdict(s) for did, s in device_states.items()},
            "alerts": [asdict(a) for a in collision_detector.check(device_states)],
        }))

    try:
        while True:
            raw = await websocket.receive_text()
            try:
                msg = json.loads(raw)
                if msg.get("type") == "ingest":
                    p = msg["payload"]
                    payload = SensorPayload(**p)
                    await ingest_sensor_data(payload)
            except Exception as e:
                await websocket.send_text(json.dumps({"type": "error", "detail": str(e)}))
    except WebSocketDisconnect:
        if websocket in ws_clients:
            ws_clients.remove(websocket)


# ─────────────────────────────────────────────────────────────────────────────
# Dev entry point
# ─────────────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
