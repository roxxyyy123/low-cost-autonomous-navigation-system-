import { useState, useEffect } from "react";

// ── Stat Card ─────────────────────────────────────────────────────────────────
function StatCard({ label, value, unit, sub, color = "#0FF", icon, warning }) {
  return (
    <div className={`relative p-5 rounded-lg border bg-white/[0.02] transition-all duration-300 ${
      warning ? "border-red-500/60 shadow-[0_0_20px_rgba(239,68,68,0.15)] animate-pulse" : "border-white/5 hover:border-white/10"
    }`}>
      <div className="flex items-start justify-between mb-3">
        <span className="text-gray-500 text-xs uppercase tracking-widest">{label}</span>
        <span className="text-lg opacity-40">{icon}</span>
      </div>
      <div className="flex items-end gap-2">
        <span className="text-3xl font-bold tabular-nums" style={{ color }}>{value ?? "—"}</span>
        {unit && <span className="text-gray-500 text-sm mb-0.5">{unit}</span>}
      </div>
      {sub && <div className="text-gray-600 text-xs mt-2">{sub}</div>}
    </div>
  );
}

// ── Sensor Health Dot ─────────────────────────────────────────────────────────
function SensorDot({ name, status }) {
  const ok = status === "OK";
  return (
    <div className="flex items-center gap-2">
      <div className={`w-2 h-2 rounded-full ${ok ? "bg-green-400" : "bg-yellow-400"} ${ok ? "" : "animate-pulse"}`} />
      <span className="text-gray-400 text-xs">{name}</span>
      <span className={`text-xs ${ok ? "text-green-500" : "text-yellow-500"}`}>{status}</span>
    </div>
  );
}

// ── Device Selector ───────────────────────────────────────────────────────────
function DeviceTab({ id, name, active, onClick }) {
  return (
    <button
      onClick={onClick}
      className={`px-4 py-2 text-xs tracking-wider uppercase rounded border transition-all ${
        active
          ? "bg-[#0FF]/10 border-[#0FF]/40 text-[#0FF]"
          : "border-white/5 text-gray-500 hover:text-gray-300"
      }`}
    >
      {name || id.slice(0, 8)}
    </button>
  );
}

// ── Speed Arc ─────────────────────────────────────────────────────────────────
function SpeedGauge({ speed = 0, max = 15 }) {
  const pct = Math.min(speed / max, 1);
  const r = 50, cx = 60, cy = 65;
  const startAngle = Math.PI * 0.8;
  const endAngle = Math.PI * 2.2;
  const range = endAngle - startAngle;
  const arcEnd = startAngle + range * pct;

  const arc = (angle, radius) => [
    cx + radius * Math.cos(angle - Math.PI / 2),
    cy + radius * Math.sin(angle - Math.PI / 2),
  ];
  const [sx, sy] = arc(startAngle, r);
  const [ex, ey] = arc(endAngle, r);
  const [ax, ay] = arc(arcEnd, r);

  const trackPath = `M ${sx} ${sy} A ${r} ${r} 0 ${range > Math.PI ? 1 : 0} 1 ${ex} ${ey}`;
  const fillPath = pct > 0
    ? `M ${sx} ${sy} A ${r} ${r} 0 ${arcEnd - startAngle > Math.PI ? 1 : 0} 1 ${ax} ${ay}`
    : "";

  return (
    <svg viewBox="0 0 120 90" className="w-full max-w-[140px] mx-auto">
      <path d={trackPath} fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth="8" strokeLinecap="round" />
      {fillPath && (
        <path d={fillPath} fill="none" stroke="#0FF" strokeWidth="8" strokeLinecap="round"
          style={{ filter: "drop-shadow(0 0 4px rgba(0,255,255,0.6))" }} />
      )}
      <text x={cx} y={cy - 2} textAnchor="middle" fill="white" fontSize="16" fontWeight="bold" fontFamily="monospace">
        {speed.toFixed(1)}
      </text>
      <text x={cx} y={cy + 14} textAnchor="middle" fill="rgba(255,255,255,0.3)" fontSize="8" fontFamily="monospace">
        m/s
      </text>
    </svg>
  );
}

// ── Compass Rose ──────────────────────────────────────────────────────────────
function CompassRose({ heading = 0 }) {
  return (
    <div className="relative w-20 h-20 mx-auto">
      <svg viewBox="0 0 80 80" className="w-full h-full">
        <circle cx="40" cy="40" r="35" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
        <circle cx="40" cy="40" r="28" fill="none" stroke="rgba(0,255,255,0.1)" strokeWidth="0.5" />
        {["N","E","S","W"].map((d,i) => {
          const a = i * 90 - 90;
          const rad = (a * Math.PI) / 180;
          return (
            <text key={d} x={40 + 22 * Math.cos(rad)} y={40 + 22 * Math.sin(rad) + 3}
              textAnchor="middle" fill={d === "N" ? "#0FF" : "rgba(255,255,255,0.3)"}
              fontSize="7" fontFamily="monospace" fontWeight="bold"
            >{d}</text>
          );
        })}
        <g transform={`rotate(${heading}, 40, 40)`}>
          <polygon points="40,12 36,40 40,36 44,40" fill="#0FF" opacity="0.9"
            style={{ filter: "drop-shadow(0 0 3px rgba(0,255,255,0.8))" }} />
          <polygon points="40,68 36,40 40,44 44,40" fill="rgba(255,255,255,0.2)" />
        </g>
        <circle cx="40" cy="40" r="3" fill="#0FF" />
      </svg>
    </div>
  );
}

// ── Main Dashboard ────────────────────────────────────────────────────────────
export default function Dashboard({ devices, alerts, connected, latency, apiUrl }) {
  const deviceIds = Object.keys(devices);
  const [activeId, setActiveId] = useState(null);

  useEffect(() => {
    if (!activeId && deviceIds.length > 0) setActiveId(deviceIds[0]);
  }, [deviceIds.length]);

  const state = activeId ? devices[activeId] : null;

  // Estimate light level from speed/heading (mock — real app reads ambient light sensor)
  const lightLevel = state ? (state.mode === "INDOOR_BLE" ? 22 : 85) : 0;
  const isIndoor = state?.mode === "INDOOR_BLE";
  const criticalAlert = alerts.some(a => a.severity === "CRITICAL");

  return (
    <div className="pt-20 px-4 pb-8 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-xl font-bold text-white tracking-tight">Sensor Dashboard</h2>
          <p className="text-gray-500 text-xs mt-1">
            {deviceIds.length} device{deviceIds.length !== 1 ? "s" : ""} active ·{" "}
            <span className={connected ? "text-green-400" : "text-red-400"}>
              {connected ? `Live · ${latency}ms` : "Disconnected"}
            </span>
          </p>
        </div>
        {criticalAlert && (
          <div className="px-4 py-2 bg-red-500/10 border border-red-500/50 rounded text-red-400 text-xs font-bold tracking-widest uppercase animate-pulse">
            ⚠ COLLISION RISK
          </div>
        )}
      </div>

      {/* Device tabs */}
      <div className="flex gap-2 flex-wrap mb-6">
        {deviceIds.map(id => (
          <DeviceTab
            key={id} id={id}
            name={devices[id]?.name || devices[id]?.device_name || id}
            active={activeId === id}
            onClick={() => setActiveId(id)}
          />
        ))}
        {deviceIds.length === 0 && (
          <p className="text-gray-600 text-sm">Waiting for devices — start mock_data_streamer.py</p>
        )}
      </div>

      {state && (
        <>
          {/* Mode banner */}
          <div className={`mb-6 px-4 py-2.5 rounded border flex items-center gap-3 text-xs ${
            isIndoor
              ? "bg-amber-500/5 border-amber-500/20 text-amber-400"
              : "bg-[#0FF]/5 border-[#0FF]/20 text-[#0FF]"
          }`}>
            <div className={`w-2 h-2 rounded-full ${isIndoor ? "bg-amber-400" : "bg-[#0FF]"} animate-pulse`} />
            <span className="font-bold uppercase tracking-widest">
              {isIndoor ? "Indoor Mode — BLE Trilateration" : "Outdoor Mode — GPS + EKF"}
            </span>
            <span className="ml-auto text-gray-500">
              GPS Accuracy: ±{state.gps_accuracy}m
            </span>
          </div>

          {/* Main stat grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
            <StatCard label="Speed" value={state.speed_mps?.toFixed(2)} unit="m/s"
              sub={`${(state.speed_mps * 3.6).toFixed(1)} km/h`} icon="◈"
              warning={alerts.some(a => (a.device_a === activeId || a.device_b === activeId) && a.severity === "CRITICAL")}
            />
            <StatCard label="Altitude" value={state.alt_m?.toFixed(1)} unit="m"
              sub={`Vert. vel: ${state.vz?.toFixed(2)} m/s`} icon="△" color="#6EE7B7"
            />
            <StatCard label="Heading" value={state.heading_deg?.toFixed(1)} unit="°"
              sub={`Roll ${state.roll_deg?.toFixed(1)}° · Pitch ${state.pitch_deg?.toFixed(1)}°`} icon="◎" color="#A78BFA"
            />
            <StatCard label="Light Level" value={lightLevel} unit="%"
              sub={lightLevel < 30 ? "Low — possible tunnel/indoor" : "Normal ambient"} icon="☀"
              color={lightLevel < 30 ? "#F59E0B" : "#FCD34D"}
              warning={lightLevel < 30 && isIndoor}
            />
          </div>

          {/* Gauges row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
            <div className="p-5 border border-white/5 rounded-lg bg-white/[0.02]">
              <div className="text-gray-500 text-xs uppercase tracking-widest mb-3">Speed Gauge</div>
              <SpeedGauge speed={state.speed_mps || 0} max={15} />
            </div>
            <div className="p-5 border border-white/5 rounded-lg bg-white/[0.02]">
              <div className="text-gray-500 text-xs uppercase tracking-widest mb-3">Compass</div>
              <CompassRose heading={state.heading_deg || 0} />
              <p className="text-center text-[#0FF] text-lg font-bold mt-2">{state.heading_deg?.toFixed(1)}°</p>
            </div>
            <div className="p-5 border border-white/5 rounded-lg bg-white/[0.02]">
              <div className="text-gray-500 text-xs uppercase tracking-widest mb-4">Sensor Health</div>
              <div className="space-y-3">
                {state.sensor_health && Object.entries(state.sensor_health).map(([k, v]) => (
                  <SensorDot key={k} name={k.toUpperCase()} status={v} />
                ))}
              </div>
            </div>
          </div>

          {/* Position */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
            {[
              { l: "Latitude", v: state.lat?.toFixed(7) },
              { l: "Longitude", v: state.lon?.toFixed(7) },
              { l: "Vel X", v: `${state.vx?.toFixed(3)} m/s` },
              { l: "Vel Y", v: `${state.vy?.toFixed(3)} m/s` },
            ].map(({ l, v }) => (
              <div key={l} className="p-4 border border-white/5 rounded-lg bg-white/[0.02]">
                <div className="text-gray-500 text-xs uppercase tracking-widest mb-1">{l}</div>
                <div className="text-white font-mono text-sm">{v}</div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* Alerts panel */}
      {alerts.length > 0 && (
        <div className="mt-4">
          <div className="text-gray-400 text-xs uppercase tracking-widest mb-3">Active Alerts</div>
          <div className="space-y-2">
            {alerts.map(a => (
              <div key={a.alert_id} className={`flex items-center justify-between px-4 py-3 rounded border text-xs ${
                a.severity === "CRITICAL"
                  ? "border-red-500/40 bg-red-500/5 text-red-300"
                  : "border-yellow-500/30 bg-yellow-500/5 text-yellow-300"
              }`}>
                <span className="font-bold">{a.severity}</span>
                <span>{a.device_a} ↔ {a.device_b}</span>
                <span>dist: {a.distance_m}m</span>
                <span>{a.ttc_sec ? `TTC: ${a.ttc_sec}s` : "Static proximity"}</span>
                <span>brg: {a.bearing_a_to_b}°</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
