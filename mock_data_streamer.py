"""
mock_data_streamer.py
━━━━━━━━━━━━━━━━━━━━
Simulates raw Android sensor packets for 4 devices:
  - Device A (ALPHA): Moving north-east at ~5 m/s
  - Device B (BETA):  Moving south at ~3 m/s (converging with ALPHA)
  - Device C (GAMMA): Slow moving, indoors (GPS degraded)
  - Device D (DELTA): Stationary

Each packet mimics real Android SensorManager output with:
  - Gaussian noise on GPS (σ = 2 m)
  - Noise on accelerometer (σ = 0.3 m/s²)
  - Slow gyro drift
  - Barometric pressure variation

Run standalone:
  python mock_data_streamer.py

Or use get_mock_packets() in tests.
"""

import asyncio
import httpx
import json
import math
import random
import time
from dataclasses import dataclass, asdict, field
from typing import List, Dict, Tuple

# ─────────────────────────────────────────────────────────────────────────────
# Physics constants
# ─────────────────────────────────────────────────────────────────────────────
EARTH_R = 6_371_000.0
STD_PRESSURE_HPA = 1013.25
GRAVITY = 9.81

# Noise parameters (realistic Android sensor specs)
GPS_NOISE_M = 2.0        # σ in metres
ACC_NOISE = 0.30         # m/s²
GYRO_NOISE = 0.008       # rad/s
MAG_NOISE = 1.5          # µT
BARO_NOISE_HPA = 0.05    # hPa (~0.4 m altitude noise)
RSSI_NOISE_DB = 3.0      # dB


def metres_to_lat(dm: float) -> float:
    return dm / 111_320.0


def metres_to_lon(dm: float, lat: float) -> float:
    return dm / (111_320.0 * math.cos(math.radians(lat)))


def alt_to_pressure(alt_m: float) -> float:
    """Barometric formula: altitude → hPa."""
    return STD_PRESSURE_HPA * (1.0 - alt_m / 44_330.0) ** (1.0 / 0.1903)


def add_gps_noise(lat: float, lon: float, sigma_m: float = GPS_NOISE_M) -> Tuple[float, float]:
    dlat = random.gauss(0, sigma_m) / 111_320.0
    dlon = random.gauss(0, sigma_m) / (111_320.0 * math.cos(math.radians(lat)))
    return lat + dlat, lon + dlon


def noisy(value: float, sigma: float) -> float:
    return value + random.gauss(0, sigma)


# ─────────────────────────────────────────────────────────────────────────────
# Device Simulation
# ─────────────────────────────────────────────────────────────────────────────

@dataclass
class SimDevice:
    device_id: str
    name: str
    lat: float
    lon: float
    alt_m: float
    speed_mps: float
    heading_deg: float    # 0 = North
    gps_degraded: bool = False   # simulate indoor
    gyro_bias: List[float] = field(default_factory=lambda: [
        random.gauss(0, 0.002) for _ in range(3)
    ])

    def step(self, dt: float = 0.1):
        """Advance physics by dt seconds."""
        heading_rad = math.radians(self.heading_deg)
        dist = self.speed_mps * dt

        # Introduce slight heading drift (~2°/s random walk)
        self.heading_deg += random.gauss(0, 0.5 * dt)
        self.heading_deg %= 360

        # Move
        self.lat += metres_to_lat(dist * math.cos(heading_rad))
        self.lon += metres_to_lon(dist * math.sin(heading_rad), self.lat)

        # Small altitude drift
        self.alt_m += random.gauss(0, 0.02)

    def make_packet(self) -> Dict:
        """Generate a realistic raw sensor packet."""
        heading_rad = math.radians(self.heading_deg)
        heading_rad_perp = heading_rad + math.pi / 2

        # ── Accelerometer (body frame, ~level device) ────────────────────
        # Linear acceleration in direction of motion
        a_forward = random.gauss(0.0, ACC_NOISE)
        ax = a_forward * math.cos(heading_rad) + random.gauss(0, ACC_NOISE * 0.3)
        ay = a_forward * math.sin(heading_rad) + random.gauss(0, ACC_NOISE * 0.3)
        az = GRAVITY + random.gauss(0, ACC_NOISE * 0.2)   # gravity dominates Z

        # ── Gyroscope ────────────────────────────────────────────────────
        gx = self.gyro_bias[0] + random.gauss(0, GYRO_NOISE)
        gy = self.gyro_bias[1] + random.gauss(0, GYRO_NOISE)
        gz = random.gauss(0, GYRO_NOISE * 2)  # yaw rate

        # ── Magnetometer (approximate Earth field, Bangalore region) ─────
        declination_rad = math.radians(-0.5)   # local declination
        field_strength = 42.0   # µT
        mx = field_strength * math.cos(heading_rad + declination_rad) + random.gauss(0, MAG_NOISE)
        my = -field_strength * math.sin(heading_rad + declination_rad) + random.gauss(0, MAG_NOISE)
        mz = random.gauss(25.0, MAG_NOISE)    # vertical component

        # ── GPS (add noise; more noise if degraded/indoor) ───────────────
        gps_sigma = GPS_NOISE_M * (8.0 if self.gps_degraded else 1.0)
        g_lat, g_lon = add_gps_noise(self.lat, self.lon, sigma_m=gps_sigma)

        # ── Barometer ────────────────────────────────────────────────────
        pressure = alt_to_pressure(self.alt_m) + random.gauss(0, BARO_NOISE_HPA)

        # ── BLE RSSI (4 beacons; distances vary with position) ───────────
        beacon_positions = [
            (12.97194, 77.59369),
            (12.97200, 77.59390),
            (12.97180, 77.59410),
            (12.97210, 77.59380),
        ]
        rssi_list = []
        for b_lat, b_lon in beacon_positions:
            d = math.sqrt(
                ((self.lat - b_lat) * 111_320.0) ** 2
                + ((self.lon - b_lon) * 111_320.0) ** 2
            )
            # Log-distance path loss: RSSI = -45 - 20*log10(d)
            rssi = -45.0 - 20.0 * math.log10(max(d, 0.1)) + random.gauss(0, RSSI_NOISE_DB)
            rssi_list.append(round(rssi, 1))

        return {
            "device_id": self.device_id,
            "device_name": self.name,
            "acc": [round(ax, 4), round(ay, 4), round(az, 4)],
            "gyro": [round(gx, 6), round(gy, 6), round(gz, 6)],
            "mag": [round(mx, 2), round(my, 2), round(mz, 2)],
            "gps": [round(g_lat, 8), round(g_lon, 8)],
            "baro": round(pressure, 3),
            "ble_rssi": rssi_list,
            "timestamp": time.time(),
        }


# ─────────────────────────────────────────────────────────────────────────────
# Fleet definition
# ─────────────────────────────────────────────────────────────────────────────

def build_fleet() -> List[SimDevice]:
    """Four simulated Android devices near Bangalore, India."""
    return [
        SimDevice(
            device_id="device_alpha",
            name="ALPHA (Rover)",
            lat=12.97160, lon=77.59340, alt_m=920.0,
            speed_mps=5.0, heading_deg=45.0,
        ),
        SimDevice(
            device_id="device_beta",
            name="BETA (Converging)",
            lat=12.97220, lon=77.59400, alt_m=920.0,
            speed_mps=3.5, heading_deg=225.0,   # heading toward ALPHA
        ),
        SimDevice(
            device_id="device_gamma",
            name="GAMMA (Indoor)",
            lat=12.97195, lon=77.59382, alt_m=920.0,
            speed_mps=0.8, heading_deg=90.0,
            gps_degraded=True,
        ),
        SimDevice(
            device_id="device_delta",
            name="DELTA (Stationary)",
            lat=12.97100, lon=77.59300, alt_m=920.0,
            speed_mps=0.0, heading_deg=0.0,
        ),
    ]


# ─────────────────────────────────────────────────────────────────────────────
# Streaming loop
# ─────────────────────────────────────────────────────────────────────────────

async def stream_to_api(
    api_base: str = "http://localhost:8000",
    interval_sec: float = 0.2,
    duration_sec: float = 60.0,
):
    """
    Continuously posts sensor packets to /ingest for each device.
    Runs for `duration_sec` seconds.
    """
    fleet = build_fleet()
    end_time = time.time() + duration_sec
    tick = 0

    async with httpx.AsyncClient(timeout=5.0) as client:
        print(f"[streamer] Starting — posting to {api_base}/ingest every {interval_sec}s")
        print(f"[streamer] Devices: {[d.name for d in fleet]}")

        while time.time() < end_time:
            for device in fleet:
                device.step(dt=interval_sec)
                packet = device.make_packet()
                try:
                    resp = await client.post(f"{api_base}/ingest", json=packet)
                    if tick % 20 == 0:   # print status every 4 seconds
                        data = resp.json()
                        fused = data.get("fused", {})
                        print(
                            f"  [{device.name}] "
                            f"lat={fused.get('lat', '?'):.6f}  "
                            f"spd={fused.get('speed_mps', 0):.2f} m/s  "
                            f"alt={fused.get('alt_m', 0):.1f} m  "
                            f"mode={fused.get('mode', '?')}  "
                            f"hdg={fused.get('heading_deg', 0):.1f}°"
                        )
                except httpx.RequestError as e:
                    print(f"  [{device.name}] POST failed: {e}")

            # Check alerts
            try:
                r = await client.get(f"{api_base}/alerts")
                alerts = r.json().get("alerts", [])
                for a in alerts:
                    print(
                        f"  ⚠  ALERT [{a['severity']}] "
                        f"{a['device_a']} ↔ {a['device_b']}  "
                        f"dist={a['distance_m']:.1f}m  "
                        f"ttc={a.get('ttc_sec', 'N/A')}s"
                    )
            except Exception:
                pass

            tick += 1
            await asyncio.sleep(interval_sec)

    print("[streamer] Done.")


def get_mock_packets(n: int = 5) -> List[Dict]:
    """
    Utility: return `n` packets from a single simulated device
    (useful for unit tests).
    """
    dev = SimDevice(
        device_id="test_device",
        name="TEST",
        lat=12.97200, lon=77.59380, alt_m=920.0,
        speed_mps=2.0, heading_deg=30.0,
    )
    packets = []
    for _ in range(n):
        dev.step(0.1)
        packets.append(dev.make_packet())
    return packets


# ─────────────────────────────────────────────────────────────────────────────
# Entry point
# ─────────────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import sys
    api = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8000"
    asyncio.run(stream_to_api(api_base=api, interval_sec=0.2, duration_sec=120.0))
