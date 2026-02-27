import { useEffect, useRef } from "react";

export default function LandingPage({ onEnter }) {
  const canvasRef = useRef(null);

  // Animated particle grid background
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    let animId;
    const resize = () => { canvas.width = canvas.offsetWidth; canvas.height = canvas.offsetHeight; };
    resize();
    window.addEventListener("resize", resize);

    const COLS = 30, ROWS = 20;
    const nodes = [];
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++)
        nodes.push({ cx: c, cy: r, phase: Math.random() * Math.PI * 2, active: Math.random() > 0.7 });

    let t = 0;
    const draw = () => {
      t += 0.012;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const cw = canvas.width / COLS, ch = canvas.height / ROWS;

      nodes.forEach((n) => {
        const x = (n.cx + 0.5) * cw, y = (n.cy + 0.5) * ch;
        const pulse = 0.5 + 0.5 * Math.sin(t * 1.2 + n.phase);
        const alpha = n.active ? 0.15 + 0.25 * pulse : 0.04 + 0.04 * pulse;
        ctx.beginPath();
        ctx.arc(x, y, n.active ? 2 : 1, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(0,255,255,${alpha})`;
        ctx.fill();
      });

      // Draw scan line
      const scanY = ((t * 40) % (canvas.height + 40)) - 20;
      const grad = ctx.createLinearGradient(0, scanY - 30, 0, scanY + 30);
      grad.addColorStop(0, "rgba(0,255,255,0)");
      grad.addColorStop(0.5, "rgba(0,255,255,0.06)");
      grad.addColorStop(1, "rgba(0,255,255,0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, scanY - 30, canvas.width, 60);

      animId = requestAnimationFrame(draw);
    };
    draw();
    return () => { cancelAnimationFrame(animId); window.removeEventListener("resize", resize); };
  }, []);

  const features = [
    { icon: "⬡", label: "Sensor Fusion", desc: "EKF fuses GPS, IMU, Barometer in real-time" },
    { icon: "◎", label: "Collision Guard", desc: "Sub-second TTC alerts across all tracked devices" },
    { icon: "⟁", label: "Path Prediction", desc: "5-second ghost trajectory using heading & velocity" },
    { icon: "▣", label: "Indoor Nav", desc: "BLE trilateration when GPS degrades indoors" },
  ];

  return (
    <div className="relative min-h-screen overflow-hidden">
      {/* BG grid canvas */}
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full opacity-60" />

      {/* Radial glow */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_40%,rgba(0,255,255,0.05)_0%,transparent_60%)]" />

      <div className="relative z-10 flex flex-col items-center justify-center min-h-screen pt-20 pb-16 px-4">
        {/* Badge */}
        <div className="mb-8 px-4 py-1.5 border border-[#0FF]/30 rounded-full text-xs text-[#0FF]/70 tracking-[0.3em] uppercase">
          Open Source · Android · Python · React
        </div>

        {/* Title */}
        <h1 className="text-center text-4xl sm:text-6xl font-bold leading-tight mb-4 tracking-tight">
          <span className="text-white">Low-Cost</span>{" "}
          <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#0FF] to-[#0AF]">
            Autonomous
          </span>
          <br />
          <span className="text-white">Navigation</span>
        </h1>

        <p className="max-w-xl text-center text-gray-400 text-base sm:text-lg mb-10 leading-relaxed">
          Turn any Android phone into a centimetre-aware autonomous navigator.
          No expensive LIDAR. No proprietary hardware.
          Just physics, math, and your mobile sensors.
        </p>

        {/* CTA */}
        <button
          onClick={onEnter}
          className="group relative px-8 py-3.5 bg-[#0FF]/10 border border-[#0FF]/40 rounded text-[#0FF] text-sm tracking-widest uppercase font-bold hover:bg-[#0FF]/20 transition-all duration-300 hover:shadow-[0_0_30px_rgba(0,255,255,0.2)]"
        >
          Launch Dashboard
          <span className="ml-3 opacity-60 group-hover:translate-x-1 transition-transform inline-block">→</span>
        </button>

        {/* Feature cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-20 max-w-4xl w-full px-2">
          {features.map((f) => (
            <div
              key={f.label}
              className="p-4 border border-white/5 bg-white/[0.03] rounded-lg hover:border-[#0FF]/20 hover:bg-[#0FF]/[0.04] transition-all duration-300 group"
            >
              <div className="text-2xl mb-2 text-[#0FF]/60 group-hover:text-[#0FF] transition-colors">{f.icon}</div>
              <div className="text-white text-xs font-bold mb-1 tracking-wider uppercase">{f.label}</div>
              <div className="text-gray-500 text-xs leading-relaxed">{f.desc}</div>
            </div>
          ))}
        </div>

        {/* Tech stack */}
        <div className="mt-16 flex flex-wrap justify-center gap-3 text-xs text-gray-600">
          {["FastAPI", "NumPy EKF", "WebSocket", "React 18", "Tailwind CSS", "Canvas API", "BLE Trilateration"].map(t => (
            <span key={t} className="px-3 py-1 border border-white/5 rounded">{t}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
