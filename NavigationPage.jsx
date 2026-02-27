import { useRef, useEffect, useState, useCallback } from "react";

// ─── Device colors ─────────────────────────────────────────────────────────
const COLORS = ["#00FFFF", "#A78BFA", "#6EE7B7", "#F59E0B", "#F87171", "#60A5FA"];

// ─── Haversine (metres) ────────────────────────────────────────────────────
function haversine(lat1, lon1, lat2, lon2) {
  const R = 6_371_000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
    Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// ─── Predict path client-side ──────────────────────────────────────────────
function predictPath(state, steps = 8, horizonSec = 4) {
  if (!state) return [];
  const pts = [];
  let lat = state.lat, lon = state.lon;
  const dt = horizonSec / steps;
  const R = 6_371_000;
  const hdg = ((state.heading_deg || 0) * Math.PI) / 180;
  const spd = state.speed_mps || 0;
  for (let i = 0; i <= steps; i++) {
    const dist = spd * dt;
    lat += (dist * Math.cos(hdg)) / R * (180 / Math.PI);
    lon += (dist * Math.sin(hdg)) / (R * Math.cos((lat * Math.PI) / 180)) * (180 / Math.PI);
    pts.push({ lat, lon, t: i * dt });
  }
  return pts;
}

// ─── Radar Canvas ──────────────────────────────────────────────────────────
function RadarCanvas({ devices, alerts, focusId, radarRange }) {
  const canvasRef = useRef(null);
  const sweepAngle = useRef(0);
  const frameRef = useRef(null);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const W = canvas.width, H = canvas.height;
    const cx = W / 2, cy = H / 2;
    const r = Math.min(W, H) / 2 - 10;

    ctx.clearRect(0, 0, W, H);

    // Background
    ctx.fillStyle = "#04080F";
    ctx.fillRect(0, 0, W, H);

    // Grid rings
    [0.25, 0.5, 0.75, 1].forEach((f) => {
      ctx.beginPath();
      ctx.arc(cx, cy, r * f, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(0,255,255,0.06)";
      ctx.lineWidth = 1;
      ctx.stroke();
      // Ring label
      ctx.fillStyle = "rgba(0,255,255,0.2)";
      ctx.font = "9px monospace";
      ctx.fillText(`${Math.round(radarRange * f)}m`, cx + r * f + 3, cy - 3);
    });

    // Cross-hair
    ctx.strokeStyle = "rgba(0,255,255,0.04)";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy); ctx.stroke();

    // Compass labels
    [["N", 0], ["E", 90], ["S", 180], ["W", 270]].forEach(([label, deg]) => {
      const rad = (deg - 90) * Math.PI / 180;
      ctx.fillStyle = label === "N" ? "#0FF" : "rgba(255,255,255,0.25)";
      ctx.font = "bold 10px monospace";
      ctx.textAlign = "center";
      ctx.fillText(label, cx + (r + 14) * Math.cos(rad), cy + (r + 14) * Math.sin(rad) + 4);
    });

    // Sweep gradient
    sweepAngle.current = (sweepAngle.current + 1.2) % 360;
    const sweepRad = (sweepAngle.current * Math.PI) / 180;
    const gradient = ctx.createConicalGradient
      ? null // fallback below
      : null;
    // Fallback sweep arc
    for (let i = 0; i < 60; i++) {
      const a = sweepRad - (i * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, a, a + Math.PI / 180);
      ctx.fillStyle = `rgba(0,255,255,${(0.08 * (60 - i)) / 60})`;
      ctx.fill();
    }

    // Reference device (focus)
    const refState = focusId ? devices[focusId] : Object.values(devices)[0];
    if (!refState) {
      frameRef.current = requestAnimationFrame(draw);
      return;
    }

    const deviceList = Object.entries(devices);
    const colorMap = {};
    deviceList.forEach(([id], i) => { colorMap[id] = COLORS[i % COLORS.length]; });

    const hasCritical = alerts.some(a => a.severity === "CRITICAL");

    // For each device, compute pixel offset from reference
    deviceList.forEach(([id, state]) => {
      const color = colorMap[id];
      const isRef = id === (focusId || deviceList[0]?.[0]);

      // Lat/lon → metres from reference
      const dx_m = (state.lon - refState.lon) * 111_320 * Math.cos(refState.lat * Math.PI / 180);
      const dy_m = -(state.lat - refState.lat) * 111_320; // flip Y (north up)
      const scale = r / radarRange;
      const px = cx + dx_m * scale;
      const py = cy + dy_m * scale;

      // Skip if outside radar range
      if (Math.abs(dx_m) > radarRange * 1.2 || Math.abs(dy_m) > radarRange * 1.2) return;

      // ── Ghost trajectory (prediction) ──────────────────────────────────
      const path = predictPath(state);
      if (path.length > 1) {
        ctx.beginPath();
        ctx.moveTo(px, py);
        path.forEach(p => {
          const gdx = (p.lon - refState.lon) * 111_320 * Math.cos(refState.lat * Math.PI / 180);
          const gdy = -(p.lat - refState.lat) * 111_320;
          ctx.lineTo(cx + gdx * scale, cy + gdy * scale);
        });
        ctx.strokeStyle = `${color}33`;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 4]);
        ctx.stroke();
        ctx.setLineDash([]);

        // Ghost dot at prediction end
        const endP = path[path.length - 1];
        const gedx = (endP.lon - refState.lon) * 111_320 * Math.cos(refState.lat * Math.PI / 180);
        const gedy = -(endP.lat - refState.lat) * 111_320;
        ctx.beginPath();
        ctx.arc(cx + gedx * scale, cy + gedy * scale, 4, 0, Math.PI * 2);
        ctx.fillStyle = `${color}40`;
        ctx.fill();
        ctx.strokeStyle = `${color}80`;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // ── Heading indicator ───────────────────────────────────────────────
      const hdgRad = ((state.heading_deg || 0) - 90) * Math.PI / 180;
      const lineLen = 22;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + lineLen * Math.cos(hdgRad), py + lineLen * Math.sin(hdgRad));
      ctx.strokeStyle = `${color}80`;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // ── Device dot ─────────────────────────────────────────────────────
      const dotR = isRef ? 9 : 6;
      // Glow
      ctx.beginPath();
      ctx.arc(px, py, dotR + 6, 0, Math.PI * 2);
      ctx.fillStyle = `${color}18`;
      ctx.fill();

      // Main dot
      ctx.beginPath();
      ctx.arc(px, py, dotR, 0, Math.PI * 2);
      ctx.fillStyle = isRef ? color : `${color}CC`;
      ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,0.5)";
      ctx.lineWidth = 1;
      ctx.stroke();

      // Label
      const dname = state.name || state.device_name || id.slice(-6);
      ctx.fillStyle = color;
      ctx.font = `bold 10px monospace`;
      ctx.textAlign = "left";
      ctx.fillText(dname.slice(0, 10), px + dotR + 5, py - dotR);
      ctx.fillStyle = "rgba(255,255,255,0.4)";
      ctx.font = "9px monospace";
      ctx.fillText(`${(state.speed_mps || 0).toFixed(1)}m/s`, px + dotR + 5, py + dotR + 2);
    });

    // ── Collision alert rings ──────────────────────────────────────────────
    if (hasCritical) {
      alerts.filter(a => a.severity === "CRITICAL").forEach(alert => {
        const sa = devices[alert.device_a];
        if (!sa || !refState) return;
        const dx = (sa.lon - refState.lon) * 111_320 * Math.cos(refState.lat * Math.PI / 180);
        const dy = -(sa.lat - refState.lat) * 111_320;
        const scale = r / radarRange;
        const flash = Math.sin(Date.now() / 200) > 0;
        if (flash) {
          ctx.beginPath();
          ctx.arc(cx + dx * scale, cy + dy * scale, 18, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(239,68,68,0.8)";
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      });
    }

    frameRef.current = requestAnimationFrame(draw);
  }, [devices, alerts, focusId, radarRange]);

  useEffect(() => {
    frameRef.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frameRef.current);
  }, [draw]);

  return (
    <canvas
      ref={canvasRef}
      width={480}
      height={480}
      className="rounded-xl border border-white/5 w-full max-w-[480px] mx-auto"
    />
  );
}

// ─── Prediction Table ─────────────────────────────────────────────────────
function PredictionTable({ devices, focusId, apiData }) {
  const state = focusId ? devices[focusId] : Object.values(devices)[0];
  if (!state) return null;
  const pts = predictPath(state, 5, 5);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs font-mono">
        <thead>
          <tr className="border-b border-white/5">
            {["T+sec", "Lat", "Lon", "Dist (m)"].map(h => (
              <th key={h} className="text-left py-2 pr-4 text-gray-500 uppercase tracking-widest text-[10px]">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {pts.map((p, i) => {
            const dist = haversine(state.lat, state.lon, p.lat, p.lon);
            return (
              <tr key={i} className="border-b border-white/[0.03] hover:bg-white/[0.02]">
                <td className="py-1.5 pr-4 text-[#0FF]">+{p.t.toFixed(1)}s</td>
                <td className="py-1.5 pr-4 text-gray-300">{p.lat.toFixed(7)}</td>
                <td className="py-1.5 pr-4 text-gray-300">{p.lon.toFixed(7)}</td>
                <td className="py-1.5 text-green-400">{dist.toFixed(2)}m</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ─── Main Navigation Page ─────────────────────────────────────────────────
export default function NavigationPage({ devices, alerts, connected, latency }) {
  const deviceIds = Object.keys(devices);
  const [focusId, setFocusId] = useState(null);
  const [radarRange, setRadarRange] = useState(50);

  useEffect(() => {
    if (!focusId && deviceIds.length > 0) setFocusId(deviceIds[0]);
  }, [deviceIds.length]);

  const criticalAlerts = alerts.filter(a => a.severity === "CRITICAL");
  const warningAlerts = alerts.filter(a => a.severity === "WARNING");

  return (
    <div className="pt-20 px-4 pb-8 max-w-7xl mx-auto">
      {/* Critical overlay banner */}
      {criticalAlerts.length > 0 && (
        <div className="mb-4 px-5 py-3 bg-red-500/10 border border-red-500/50 rounded-lg flex items-center gap-4 animate-pulse">
          <div className="text-red-400 text-xl">⚠</div>
          <div>
            <div className="text-red-300 font-bold text-sm tracking-widest uppercase">COLLISION IMMINENT</div>
            <div className="text-red-400/70 text-xs">
              {criticalAlerts.map(a => `${a.device_a} ↔ ${a.device_b} · ${a.distance_m}m · TTC: ${a.ttc_sec ?? "—"}s`).join("  |  ")}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_480px] gap-6">
        {/* LEFT PANEL */}
        <div className="space-y-4">
          {/* Controls */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="text-gray-500 text-xs uppercase tracking-widest">Focus:</div>
            {deviceIds.map((id, i) => (
              <button key={id} onClick={() => setFocusId(id)}
                className={`px-3 py-1.5 text-xs rounded border transition-all ${
                  focusId === id
                    ? "border-[#0FF]/40 bg-[#0FF]/10 text-[#0FF]"
                    : "border-white/5 text-gray-500 hover:text-white"
                }`}
                style={{ color: focusId === id ? COLORS[i % COLORS.length] : undefined,
                         borderColor: focusId === id ? `${COLORS[i % COLORS.length]}40` : undefined }}
              >
                {devices[id]?.name || id.slice(0, 12)}
              </button>
            ))}
            <div className="ml-auto flex items-center gap-2">
              <span className="text-gray-500 text-xs">Range:</span>
              {[25, 50, 100, 200].map(v => (
                <button key={v} onClick={() => setRadarRange(v)}
                  className={`px-2 py-1 text-xs rounded border transition-all ${
                    radarRange === v ? "border-[#0FF]/40 bg-[#0FF]/10 text-[#0FF]" : "border-white/5 text-gray-500"
                  }`}>
                  {v}m
                </button>
              ))}
            </div>
          </div>

          {/* Prediction table */}
          <div className="p-4 border border-white/5 rounded-lg bg-white/[0.02]">
            <div className="text-gray-400 text-xs uppercase tracking-widest mb-3 flex items-center gap-2">
              <span className="text-[#0FF]">⟁</span> Path Prediction (next 5 seconds)
            </div>
            <PredictionTable devices={devices} focusId={focusId} />
          </div>

          {/* Alert list */}
          <div className="p-4 border border-white/5 rounded-lg bg-white/[0.02]">
            <div className="text-gray-400 text-xs uppercase tracking-widest mb-3 flex items-center gap-2">
              <span>◎</span> Proximity Alerts
              <span className="ml-auto text-gray-600">{alerts.length} active</span>
            </div>
            {alerts.length === 0 ? (
              <p className="text-gray-600 text-xs">All clear — no devices within warning range</p>
            ) : (
              <div className="space-y-2">
                {alerts.map(a => (
                  <div key={a.alert_id}
                    className={`flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5 rounded border text-xs font-mono ${
                      a.severity === "CRITICAL"
                        ? "border-red-500/40 bg-red-500/5 text-red-300"
                        : "border-yellow-400/20 bg-yellow-400/5 text-yellow-300"
                    }`}
                  >
                    <span className="font-bold w-16">{a.severity}</span>
                    <span className="text-white">{a.device_a.slice(7)} ↔ {a.device_b.slice(7)}</span>
                    <span>📏 {a.distance_m}m</span>
                    <span>⏱ TTC: {a.ttc_sec != null ? `${a.ttc_sec}s` : "—"}</span>
                    <span>🧭 {a.bearing_a_to_b}°</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Device summary table */}
          <div className="p-4 border border-white/5 rounded-lg bg-white/[0.02]">
            <div className="text-gray-400 text-xs uppercase tracking-widest mb-3">Device Registry</div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs font-mono">
                <thead>
                  <tr className="border-b border-white/5">
                    {["Device","Mode","Speed","Heading","Lat","Lon","GPS Acc"].map(h => (
                      <th key={h} className="text-left py-2 pr-3 text-gray-500 uppercase text-[10px] tracking-wider">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {deviceIds.map((id, i) => {
                    const s = devices[id];
                    return (
                      <tr key={id} className="border-b border-white/[0.03] hover:bg-white/[0.02] cursor-pointer"
                        onClick={() => setFocusId(id)}>
                        <td className="py-2 pr-3" style={{ color: COLORS[i % COLORS.length] }}>
                          {s.name || id.slice(7, 14)}
                        </td>
                        <td className="py-2 pr-3">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] ${
                            s.mode === "INDOOR_BLE"
                              ? "bg-amber-500/20 text-amber-300"
                              : "bg-[#0FF]/10 text-[#0FF]"
                          }`}>{s.mode}</span>
                        </td>
                        <td className="py-2 pr-3 text-green-400">{s.speed_mps?.toFixed(2)}</td>
                        <td className="py-2 pr-3 text-purple-300">{s.heading_deg?.toFixed(1)}°</td>
                        <td className="py-2 pr-3 text-gray-300">{s.lat?.toFixed(6)}</td>
                        <td className="py-2 pr-3 text-gray-300">{s.lon?.toFixed(6)}</td>
                        <td className="py-2 text-gray-400">±{s.gps_accuracy?.toFixed(1)}m</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* RIGHT — RADAR */}
        <div className="space-y-4">
          <div className="p-4 border border-white/5 rounded-xl bg-white/[0.02]">
            <div className="flex items-center justify-between mb-3">
              <div className="text-gray-400 text-xs uppercase tracking-widest">Radar View</div>
              <div className="flex items-center gap-2 text-xs text-gray-500">
                <span className="w-3 h-px bg-[#0FF]/40 inline-block border-dashed border-t"></span> Ghost path
                <span className="w-2 h-2 rounded-full bg-[#0FF] ml-2"></span> Live pos
              </div>
            </div>
            {Object.keys(devices).length > 0 ? (
              <RadarCanvas
                devices={devices}
                alerts={alerts}
                focusId={focusId}
                radarRange={radarRange}
              />
            ) : (
              <div className="flex items-center justify-center h-[480px] text-gray-600 text-sm">
                No devices detected — run mock_data_streamer.py
              </div>
            )}
          </div>

          {/* Legend */}
          <div className="p-4 border border-white/5 rounded-lg bg-white/[0.02] text-xs space-y-2 font-mono">
            <div className="text-gray-500 uppercase tracking-widest mb-2">Legend</div>
            {deviceIds.map((id, i) => (
              <div key={id} className="flex items-center gap-2">
                <div className="w-3 h-3 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
                <span className="text-gray-300">{devices[id]?.name || id}</span>
                <span className="ml-auto text-gray-500">{devices[id]?.mode}</span>
              </div>
            ))}
          </div>

          {/* Live status */}
          <div className="p-3 border border-white/5 rounded-lg bg-white/[0.02] flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <div className={`w-2 h-2 rounded-full ${connected ? "bg-green-400 animate-pulse" : "bg-red-500"}`} />
              <span className="text-gray-400">{connected ? "Live stream" : "Disconnected"}</span>
            </div>
            <span className="text-gray-600">{connected ? `${latency}ms latency` : "Reconnecting..."}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
