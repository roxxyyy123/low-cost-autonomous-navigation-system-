# NavOS — Low-Cost Mobile Autonomous Navigation System

A full-stack prototype that transforms raw Android sensor data into a safe autonomous navigation platform using EKF sensor fusion, path prediction, and real-time collision detection.

---

## Architecture

```
nav-system/
├── backend/
│   ├── fusion_engine.py       ← 9-state EKF (GPS + IMU + Baro)
│   ├── navigation.py          ← Path prediction + BLE indoor + Collision detector
│   ├── main.py                ← FastAPI server (REST + WebSocket)
│   ├── mock_data_streamer.py  ← 4-device Android sensor simulator
│   └── requirements.txt
└── frontend/
    ├── src/
    │   ├── App.jsx             ← Root + nav bar
    │   ├── hooks/
    │   │   └── useNavigation.js ← WebSocket hook (auto-reconnect)
    │   └── pages/
    │       ├── LandingPage.jsx ← Hero section with particle canvas
    │       ├── Dashboard.jsx   ← Sensor cards, gauges, health
    │       └── NavigationPage.jsx ← Radar + prediction + alerts
    ├── index.html
    ├── package.json
    ├── vite.config.js
    └── tailwind.config.js
```

---

## Features

| Feature | Implementation |
|---|---|
| **Sensor Fusion** | 9-state EKF fuses GPS, barometer, accelerometer, gyroscope, magnetometer |
| **Path Prediction** | Constant-velocity + heading model, 5s horizon, 10 waypoints |
| **Collision Detection** | Haversine distance + closing-speed TTC calculation, WARNING/CRITICAL severity |
| **Indoor Navigation** | BLE RSSI trilateration (weighted least-squares) when GPS accuracy > 15m |
| **Real-time Streaming** | WebSocket `/stream` pushes fused state + alerts at 10Hz |

---

## Quick Start

### Backend

```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

### Mock Data Streamer (in a second terminal)

```bash
cd backend
python mock_data_streamer.py
# Streams 4 devices: ALPHA, BETA (converging), GAMMA (indoor), DELTA (stationary)
```

### Frontend

```bash
cd frontend
npm install
npm run dev
# Opens at http://localhost:5173
```

---

## API Reference

| Method | Endpoint | Description |
|---|---|---|
| GET | `/` | Health check + uptime |
| GET | `/status` | Per-device sensor health |
| GET | `/devices` | All active fused device states |
| POST | `/ingest` | Accept raw sensor packet |
| GET | `/predict/{id}` | Trajectory prediction (query: `horizon`, `steps`) |
| GET | `/alerts` | Active collision alerts |
| WS | `/stream` | Real-time push (100ms interval) |

### POST /ingest — Sensor Packet Format

```json
{
  "device_id": "device_alpha",
  "device_name": "ALPHA (Rover)",
  "acc": [0.12, -0.08, 9.81],
  "gyro": [0.001, -0.002, 0.005],
  "mag": [38.2, -18.4, 24.1],
  "gps": [12.971634, 77.593421],
  "baro": 906.23,
  "ble_rssi": [-58.3, -72.1, -65.4, -80.2],
  "timestamp": 1719000000.123
}
```

---

## EKF State Vector

```
x = [Δlat(m), Δlon(m), Δalt(m), vx, vy, vz, roll, pitch, yaw]
```

- **Predict**: IMU accelerometer as process model; gyroscope integrates attitude
- **Update 1**: GPS measurement (H selects positions [0,1])  
- **Update 2**: Barometer measurement (H selects altitude [2])
- **Mode switch**: If `√(P[0,0]+P[1,1]) * 111320 > 15m` → BLE trilateration

---

## Collision Detection Logic

```python
# Closing speed via heading vectors
v1 = speed1 * [cos(h1), sin(h1)]
v2 = speed2 * [cos(h2), sin(h2)]
closing_speed = dot(v1 - v2, unit_vector_1_to_2)
TTC = distance / closing_speed   # only if closing_speed > 0

# Thresholds
WARNING:  distance < 20m
CRITICAL: distance < 8m  OR  TTC < 2s
```

---

## Dummy Dataset (mock_data_streamer.py)

| Device | Behavior | Start Position |
|---|---|---|
| ALPHA | Moving NE at 5 m/s | 12.9716°N, 77.5934°E |
| BETA | Moving SW at 3.5 m/s (converges with ALPHA) | 12.9722°N, 77.5940°E |
| GAMMA | Slow indoor (GPS degraded 8×) | 12.9720°N, 77.5938°E |
| DELTA | Stationary | 12.9710°N, 77.5930°E |

Noise model (realistic Android sensor specs):
- GPS: σ = 2m (outdoor) / 16m (indoor)
- Accelerometer: σ = 0.3 m/s²
- Gyroscope: σ = 0.008 rad/s + per-device bias
- Magnetometer: σ = 1.5 µT
- Barometer: σ = 0.05 hPa (~0.4m altitude)
- BLE RSSI: σ = 3 dB, log-distance path loss model
