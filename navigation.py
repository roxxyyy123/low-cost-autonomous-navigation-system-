"""
Path Prediction & Collision Detection Module
- predict_trajectory(): projects device position 3-5 s into the future
- CollisionDetector: compares all devices and issues proximity alerts
"""

import numpy as np
import math
import time
import uuid
from dataclasses import dataclass, field
from typing import List, Dict, Optional, Tuple

from fusion_engine import FusedState


# ─────────────────────────────────────────────────────────────────────────────
# Constants
# ─────────────────────────────────────────────────────────────────────────────
EARTH_RADIUS_M = 6_371_000.0
WARNING_DIST_M = 20.0      # show yellow alert
CRITICAL_DIST_M = 8.0      # show red alert / emergency stop
TTC_CRITICAL_SEC = 2.0     # time-to-collision threshold for CRITICAL upgrade


# ─────────────────────────────────────────────────────────────────────────────
# Haversine distance
# ─────────────────────────────────────────────────────────────────────────────
def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Returns distance in metres between two WGS-84 coordinates."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(math.sqrt(a))


def bearing_between(lat1, lon1, lat2, lon2) -> float:
    """Initial bearing (degrees) from point 1 → point 2."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dlambda = math.radians(lon2 - lon1)
    x = math.sin(dlambda) * math.cos(phi2)
    y = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(dlambda)
    return (math.degrees(math.atan2(x, y)) + 360) % 360


# ─────────────────────────────────────────────────────────────────────────────
# Path Prediction
# ─────────────────────────────────────────────────────────────────────────────
@dataclass
class TrajectoryPoint:
    lat: float
    lon: float
    alt_m: float
    t_offset_sec: float    # seconds from now


def predict_trajectory(
    state: FusedState,
    horizon_sec: float = 5.0,
    steps: int = 10,
    deceleration: float = 0.0   # m/s² — positive means slowing down
) -> List[TrajectoryPoint]:
    """
    Constant-velocity + heading model with optional linear deceleration.
    Projects position over [0 … horizon_sec] in `steps` increments.
    Returns a list of predicted lat/lon/alt waypoints.
    """
    points: List[TrajectoryPoint] = []
    lat, lon, alt = state.lat, state.lon, state.alt_m
    speed = state.speed_mps
    heading_rad = math.radians(state.heading_deg)
    vz = state.vz

    dt = horizon_sec / steps

    for i in range(steps + 1):
        t = i * dt
        # Linear deceleration
        v = max(0.0, speed - deceleration * t)
        dist = v * dt  # metres travelled in this interval

        # Displace lat/lon using flat-earth approximation
        dlat = (dist * math.cos(heading_rad)) / EARTH_RADIUS_M
        dlon = (dist * math.sin(heading_rad)) / (EARTH_RADIUS_M * math.cos(math.radians(lat)))
        lat += math.degrees(dlat)
        lon += math.degrees(dlon)
        alt += vz * dt

        points.append(TrajectoryPoint(
            lat=round(lat, 8),
            lon=round(lon, 8),
            alt_m=round(alt, 2),
            t_offset_sec=round(t, 2)
        ))

    return points


# ─────────────────────────────────────────────────────────────────────────────
# BLE Indoor Positioning
# ─────────────────────────────────────────────────────────────────────────────
@dataclass
class BLEBeacon:
    beacon_id: str
    lat: float
    lon: float
    ref_rssi: float = -40.0     # RSSI at 1 m
    path_loss_exp: float = 2.0  # environment factor


def ble_distance_from_rssi(rssi: float, beacon: BLEBeacon) -> float:
    """Log-distance path loss model → distance in metres."""
    if rssi >= beacon.ref_rssi:
        return 0.1
    return 10 ** ((beacon.ref_rssi - rssi) / (10 * beacon.path_loss_exp))


def trilaterate_ble(
    beacons: List[BLEBeacon],
    rssi_values: List[float]
) -> Optional[Tuple[float, float]]:
    """
    Weighted least-squares trilateration from ≥ 3 BLE beacons.
    Returns (lat, lon) or None if insufficient data.
    """
    if len(beacons) < 3 or len(rssi_values) < 3:
        return None

    # Build system of linear equations from beacon distances
    distances = [ble_distance_from_rssi(rssi_values[i], beacons[i]) for i in range(len(beacons))]

    # Convert to a flat metric space (metres from first beacon)
    ref_lat, ref_lon = beacons[0].lat, beacons[0].lon
    scale_lat = 111_320.0
    scale_lon = 111_320.0 * math.cos(math.radians(ref_lat))

    A_rows, b_rows = [], []
    for i in range(1, len(beacons)):
        xi = (beacons[i].lat - ref_lat) * scale_lat
        yi = (beacons[i].lon - ref_lon) * scale_lon
        ri, r0 = distances[i], distances[0]
        A_rows.append([2 * xi, 2 * yi])
        b_rows.append(xi ** 2 + yi ** 2 - ri ** 2 + r0 ** 2)

    A = np.array(A_rows)
    b = np.array(b_rows)

    try:
        x_hat, _, _, _ = np.linalg.lstsq(A, b, rcond=None)
        lat_est = ref_lat + x_hat[0] / scale_lat
        lon_est = ref_lon + x_hat[1] / scale_lon
        return float(lat_est), float(lon_est)
    except np.linalg.LinAlgError:
        return None


# ─────────────────────────────────────────────────────────────────────────────
# Collision Detector
# ─────────────────────────────────────────────────────────────────────────────
@dataclass
class CollisionAlert:
    alert_id: str
    device_a: str
    device_b: str
    distance_m: float
    severity: str                      # "WARNING" | "CRITICAL"
    ttc_sec: Optional[float]           # time-to-collision
    bearing_a_to_b: float
    timestamp: float = field(default_factory=time.time)


class CollisionDetector:
    """
    Compares all active device states pairwise.
    Uses closing-speed (dot product of relative velocity) to estimate TTC.
    """

    def __init__(self):
        self.active_alerts: Dict[str, CollisionAlert] = {}

    @staticmethod
    def _closing_speed(
        s1: FusedState, s2: FusedState, dist_m: float
    ) -> Optional[float]:
        """
        Returns time-to-collision in seconds if devices are converging, else None.
        Uses heading vectors to compute relative approach speed.
        """
        if dist_m < 0.1 or s1.speed_mps < 0.05 and s2.speed_mps < 0.05:
            return None

        h1 = math.radians(s1.heading_deg)
        h2 = math.radians(s2.heading_deg)

        # Velocity vectors (m/s in North-East frame)
        v1 = np.array([s1.speed_mps * math.cos(h1), s1.speed_mps * math.sin(h1)])
        v2 = np.array([s2.speed_mps * math.cos(h2), s2.speed_mps * math.sin(h2)])

        # Unit vector from device 1 → device 2
        bearing = math.radians(bearing_between(s1.lat, s1.lon, s2.lat, s2.lon))
        d_unit = np.array([math.cos(bearing), math.sin(bearing)])

        # Closing speed = component of relative velocity along d_unit (positive = converging)
        rel_v = v1 - v2
        closing = float(np.dot(rel_v, d_unit))

        if closing <= 0:
            return None   # diverging
        return dist_m / closing

    def check(self, devices: Dict[str, FusedState]) -> List[CollisionAlert]:
        """
        Pairwise check of all devices.
        Returns a list of current active alerts.
        """
        alerts: List[CollisionAlert] = []
        ids = list(devices.keys())

        for i in range(len(ids)):
            for j in range(i + 1, len(ids)):
                id_a, id_b = ids[i], ids[j]
                s1, s2 = devices[id_a], devices[id_b]

                dist = haversine_m(s1.lat, s1.lon, s2.lat, s2.lon)

                if dist > WARNING_DIST_M:
                    continue

                ttc = self._closing_speed(s1, s2, dist)

                # Severity logic
                if dist <= CRITICAL_DIST_M or (ttc is not None and ttc <= TTC_CRITICAL_SEC):
                    severity = "CRITICAL"
                else:
                    severity = "WARNING"

                pair_key = f"{min(id_a, id_b)}__{max(id_a, id_b)}"
                alert = CollisionAlert(
                    alert_id=pair_key,
                    device_a=id_a,
                    device_b=id_b,
                    distance_m=round(dist, 2),
                    severity=severity,
                    ttc_sec=round(ttc, 2) if ttc else None,
                    bearing_a_to_b=round(bearing_between(s1.lat, s1.lon, s2.lat, s2.lon), 1)
                )
                alerts.append(alert)
                self.active_alerts[pair_key] = alert

        # Expire stale alerts
        for key in list(self.active_alerts.keys()):
            if key not in {a.alert_id for a in alerts}:
                del self.active_alerts[key]

        return alerts
