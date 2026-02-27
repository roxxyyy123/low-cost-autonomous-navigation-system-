"""
Extended Kalman Filter (EKF) Fusion Engine
Fuses: GPS (lat/lon), Barometer (altitude), IMU (accel + gyro + mag)
State vector: [lat, lon, alt, vx, vy, vz, roll, pitch, yaw]
"""

import numpy as np
from dataclasses import dataclass, field
from typing import Optional
import time


@dataclass
class SensorPacket:
    """Raw sensor data packet from Android device."""
    acc: list        # [ax, ay, az] m/s²
    gyro: list       # [gx, gy, gz] rad/s
    mag: list        # [mx, my, mz] µT
    gps: list        # [lat, lon]
    baro: float      # pressure in hPa
    ble_rssi: list   # list of RSSI values from BLE beacons
    timestamp: float = field(default_factory=time.time)


@dataclass
class FusedState:
    """Output of the EKF fusion."""
    lat: float
    lon: float
    alt_m: float
    speed_mps: float
    heading_deg: float
    roll_deg: float
    pitch_deg: float
    vx: float
    vy: float
    vz: float
    gps_accuracy: float      # estimated position error (m)
    mode: str                # "GPS" | "INDOOR_BLE"
    sensor_health: dict
    timestamp: float = field(default_factory=time.time)


# ─────────────────────────────────────────────────────────────────────────────
# Constants
# ─────────────────────────────────────────────────────────────────────────────
SEA_LEVEL_PRESSURE_HPA = 1013.25
GPS_NOISE_VAR = 2.0          # metres²
BARO_NOISE_VAR = 0.5         # metres²
ACC_NOISE_VAR = 0.1          # m²/s⁴
GYRO_NOISE_VAR = 0.001       # rad²/s²
PROCESS_NOISE_POS = 0.01
PROCESS_NOISE_VEL = 0.1
PROCESS_NOISE_ATT = 0.005
GPS_INDOOR_THRESHOLD = 15.0  # m — switch to BLE if GPS accuracy > this


class EKFNavigationFilter:
    """
    9-state EKF:
    State x = [lat_err, lon_err, alt_err, vx, vy, vz, roll, pitch, yaw]
    where lat_err / lon_err are deviations from a reference point in metres.
    """

    def __init__(self):
        # ── State estimate (9×1) ──────────────────────────────────────────
        self.x = np.zeros(9)

        # ── Error covariance (9×9) ────────────────────────────────────────
        self.P = np.eye(9) * 1.0          # tighter initial uncertainty

        # ── Process noise covariance Q ────────────────────────────────────
        q_p = PROCESS_NOISE_POS
        q_v = PROCESS_NOISE_VEL
        q_a = PROCESS_NOISE_ATT
        self.Q = np.diag([q_p, q_p, q_p, q_v, q_v, q_v, q_a, q_a, q_a])

        # ── Measurement noise ─────────────────────────────────────────────
        self.R_gps = np.diag([GPS_NOISE_VAR, GPS_NOISE_VAR])
        self.R_baro = np.array([[BARO_NOISE_VAR]])
        self.R_imu = np.diag([ACC_NOISE_VAR] * 3)

        # ── Internal state ────────────────────────────────────────────────
        self.ref_lat: Optional[float] = None
        self.ref_lon: Optional[float] = None
        self.ref_alt: float = 0.0
        self.last_time: float = time.time()

        # Gravity vector in body frame
        self.g = np.array([0.0, 0.0, 9.81])

    # ── Coordinate helpers ────────────────────────────────────────────────────
    @staticmethod
    def _lat_to_metres(dlat: float) -> float:
        return dlat * 111_320.0

    @staticmethod
    def _lon_to_metres(dlon: float, lat: float) -> float:
        return dlon * 111_320.0 * np.cos(np.radians(lat))

    @staticmethod
    def _metres_to_lat(dm: float) -> float:
        return dm / 111_320.0

    @staticmethod
    def _metres_to_lon(dm: float, lat: float) -> float:
        return dm / (111_320.0 * np.cos(np.radians(lat)))

    @staticmethod
    def _baro_to_alt(pressure_hpa: float) -> float:
        """International barometric formula → altitude in metres."""
        return 44_330.0 * (1.0 - (pressure_hpa / SEA_LEVEL_PRESSURE_HPA) ** 0.1903)

    # ── State transition (F matrix) ───────────────────────────────────────────
    def _F_matrix(self, dt: float) -> np.ndarray:
        F = np.eye(9)
        # position += velocity * dt
        F[0, 3] = dt
        F[1, 4] = dt
        F[2, 5] = dt
        return F

    # ── Predict step ──────────────────────────────────────────────────────────
    def _predict(self, dt: float, acc_body: np.ndarray):
        """Propagate state forward using IMU as the process model."""
        roll, pitch, yaw = self.x[6], self.x[7], self.x[8]

        # Rotation matrix body → navigation frame
        R = self._rotation_matrix(roll, pitch, yaw)

        # Acceleration in nav frame (remove gravity)
        acc_nav = R @ acc_body - self.g

        # Augment velocity with acceleration
        self.x[3] += acc_nav[0] * dt
        self.x[4] += acc_nav[1] * dt
        self.x[5] += acc_nav[2] * dt

        F = self._F_matrix(dt)
        self.x = F @ self.x
        self.P = F @ self.P @ F.T + self.Q

    # ── Update step ───────────────────────────────────────────────────────────
    def _update(self, z: np.ndarray, H: np.ndarray, R: np.ndarray):
        """Generic EKF measurement update."""
        y = z - H @ self.x                          # innovation
        S = H @ self.P @ H.T + R                    # innovation covariance
        K = self.P @ H.T @ np.linalg.inv(S)         # Kalman gain
        self.x = self.x + K @ y
        self.P = (np.eye(9) - K @ H) @ self.P

    @staticmethod
    def _rotation_matrix(roll: float, pitch: float, yaw: float) -> np.ndarray:
        """ZYX Euler → rotation matrix."""
        cr, sr = np.cos(roll), np.sin(roll)
        cp, sp = np.cos(pitch), np.sin(pitch)
        cy, sy = np.cos(yaw), np.sin(yaw)
        return np.array([
            [cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr],
            [sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr],
            [-sp,     cp * sr,                cp * cr               ]
        ])

    @staticmethod
    def _compute_heading_from_mag(mag: np.ndarray, roll: float, pitch: float) -> float:
        """Tilt-compensated compass heading in degrees."""
        mx, my, mz = mag
        cos_roll, sin_roll = np.cos(roll), np.sin(roll)
        cos_pitch, sin_pitch = np.cos(pitch), np.sin(pitch)
        Xh = mx * cos_pitch + mz * sin_pitch
        Yh = mx * sin_roll * sin_pitch + my * cos_roll - mz * sin_roll * cos_pitch
        heading = np.degrees(np.arctan2(-Yh, Xh))
        return (heading + 360.0) % 360.0

    # ── Main fusion call ──────────────────────────────────────────────────────
    def update(self, packet: SensorPacket) -> FusedState:
        now = packet.timestamp
        dt = min(now - self.last_time, 0.5)   # cap dt to 500 ms
        self.last_time = now

        acc = np.array(packet.acc, dtype=float)
        gyro = np.array(packet.gyro, dtype=float)
        mag = np.array(packet.mag, dtype=float)

        # ── Initialise reference on first packet ────────────────────────────
        if self.ref_lat is None:
            self.ref_lat, self.ref_lon = packet.gps
            self.ref_alt = self._baro_to_alt(packet.baro)
            return self._build_state(packet, mode="GPS")

        # ── 1. Attitude update via gyro integration ──────────────────────────
        self.x[6] += gyro[0] * dt
        self.x[7] += gyro[1] * dt
        self.x[8] += gyro[2] * dt

        # ── 2. EKF predict with accelerometer ───────────────────────────────
        self._predict(dt, acc)

        # ── 3. GPS measurement update ────────────────────────────────────────
        gps_lat, gps_lon = packet.gps
        z_gps = np.array([
            self._lat_to_metres(gps_lat - self.ref_lat),
            self._lon_to_metres(gps_lon - self.ref_lon, self.ref_lat)
        ])
        H_gps = np.zeros((2, 9))
        H_gps[0, 0] = 1.0
        H_gps[1, 1] = 1.0
        self._update(z_gps, H_gps, self.R_gps)

        # ── 4. Barometer update ──────────────────────────────────────────────
        baro_alt = self._baro_to_alt(packet.baro) - self.ref_alt
        H_baro = np.zeros((1, 9))
        H_baro[0, 2] = 1.0
        self._update(np.array([baro_alt]), H_baro, self.R_baro)

        # ── 5. Derive fused lat/lon ──────────────────────────────────────────
        fused_lat = self.ref_lat + self._metres_to_lat(self.x[0])
        fused_lon = self.ref_lon + self._metres_to_lon(self.x[1], self.ref_lat)
        fused_alt = self.ref_alt + self.x[2]

        # ── 6. Estimate GPS accuracy from covariance ─────────────────────────
        pos_std = np.sqrt(self.P[0, 0] + self.P[1, 1])
        gps_accuracy_m = max(1.0, pos_std * 111_320.0 * 0.5)

        # ── 7. Mode decision: GPS vs BLE indoor ─────────────────────────────
        mode = "INDOOR_BLE" if gps_accuracy_m > GPS_INDOOR_THRESHOLD else "GPS"

        # ── 8. Speed & heading ───────────────────────────────────────────────
        speed = np.sqrt(self.x[3] ** 2 + self.x[4] ** 2)
        heading = self._compute_heading_from_mag(mag, self.x[6], self.x[7])

        sensor_health = {
            "gps": "OK" if gps_accuracy_m < 10 else "DEGRADED",
            "imu": "OK" if np.linalg.norm(acc) < 30 else "DEGRADED",
            "baro": "OK",
            "ble": "OK" if len(packet.ble_rssi) >= 2 else "INSUFFICIENT_BEACONS"
        }

        return FusedState(
            lat=round(fused_lat, 8),
            lon=round(fused_lon, 8),
            alt_m=round(fused_alt, 2),
            speed_mps=round(float(speed), 3),
            heading_deg=round(float(heading), 1),
            roll_deg=round(float(np.degrees(self.x[6])), 2),
            pitch_deg=round(float(np.degrees(self.x[7])), 2),
            vx=round(float(self.x[3]), 3),
            vy=round(float(self.x[4]), 3),
            vz=round(float(self.x[5]), 3),
            gps_accuracy=round(gps_accuracy_m, 2),
            mode=mode,
            sensor_health=sensor_health,
            timestamp=now
        )

    def _build_state(self, packet: SensorPacket, mode: str) -> FusedState:
        """Return an initial fused state from raw GPS only."""
        mag = np.array(packet.mag, dtype=float)
        heading = self._compute_heading_from_mag(mag, 0.0, 0.0)
        return FusedState(
            lat=packet.gps[0], lon=packet.gps[1],
            alt_m=self._baro_to_alt(packet.baro),
            speed_mps=0.0, heading_deg=float(heading),
            roll_deg=0.0, pitch_deg=0.0,
            vx=0.0, vy=0.0, vz=0.0,
            gps_accuracy=50.0, mode=mode,
            sensor_health={"gps": "OK", "imu": "OK", "baro": "OK", "ble": "OK"},
            timestamp=packet.timestamp
        )
