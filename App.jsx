import { useState } from "react";
import LandingPage from "./pages/LandingPage";
import Dashboard from "./pages/Dashboard";
import NavigationPage from "./pages/NavigationPage";
import { useNavigation } from "./hooks/useNavigation";

const WS_URL = "ws://localhost:8000/stream";
const API_URL = "http://localhost:8000";

export default function App() {
  const [page, setPage] = useState("landing");
  const navData = useNavigation(WS_URL);

  return (
    <div className="min-h-screen bg-[#050A14] text-white font-mono">
      <Nav page={page} setPage={setPage} connected={navData.connected} />
      {page === "landing" && <LandingPage onEnter={() => setPage("dashboard")} />}
      {page === "dashboard" && <Dashboard {...navData} apiUrl={API_URL} />}
      {page === "navigation" && <NavigationPage {...navData} apiUrl={API_URL} />}
    </div>
  );
}

function Nav({ page, setPage, connected }) {
  return (
    <nav className="fixed top-0 left-0 right-0 z-50 flex items-center justify-between px-6 py-3 bg-[#050A14]/90 backdrop-blur border-b border-[#0FF]/10">
      <div className="flex items-center gap-3">
        <div className="w-7 h-7 rounded border border-[#0FF]/40 flex items-center justify-center">
          <svg viewBox="0 0 24 24" className="w-4 h-4 fill-[#0FF]">
            <path d="M12 2L4 20l8-4 8 4z" />
          </svg>
        </div>
        <span className="text-[#0FF] text-sm tracking-[0.2em] uppercase font-bold">NavOS</span>
        <span className="text-gray-600 text-xs hidden sm:block">/ Mobile Autonomous Navigation</span>
      </div>
      <div className="flex items-center gap-6">
        {["landing", "dashboard", "navigation"].map((p) => (
          <button
            key={p}
            onClick={() => setPage(p)}
            className={`text-xs uppercase tracking-widest transition-colors ${
              page === p ? "text-[#0FF]" : "text-gray-500 hover:text-gray-300"
            }`}
          >
            {p === "landing" ? "Home" : p === "dashboard" ? "Dashboard" : "Radar"}
          </button>
        ))}
        <div className="flex items-center gap-2">
          <div className={`w-2 h-2 rounded-full ${connected ? "bg-green-400 animate-pulse" : "bg-red-500"}`} />
          <span className="text-xs text-gray-500">{connected ? "LIVE" : "OFFLINE"}</span>
        </div>
      </div>
    </nav>
  );
}
