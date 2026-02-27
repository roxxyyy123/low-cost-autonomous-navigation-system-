import { useState, useEffect, useRef, useCallback } from "react";

export function useNavigation(wsUrl = "ws://localhost:8000/stream") {
  const [devices, setDevices] = useState({});
  const [alerts, setAlerts] = useState([]);
  const [connected, setConnected] = useState(false);
  const [latency, setLatency] = useState(0);
  const wsRef = useRef(null);
  const pingRef = useRef(null);

  const connect = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      setConnected(true);
      pingRef.current = Date.now();
    };

    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === "update" || msg.type === "snapshot") {
        setLatency(Date.now() - (pingRef.current || Date.now()));
        pingRef.current = Date.now();
        if (msg.devices) setDevices(msg.devices);
        if (msg.alerts) setAlerts(msg.alerts);
      }
    };

    ws.onerror = () => setConnected(false);
    ws.onclose = () => {
      setConnected(false);
      setTimeout(connect, 2000); // auto-reconnect
    };
  }, [wsUrl]);

  useEffect(() => {
    connect();
    return () => wsRef.current?.close();
  }, [connect]);

  return { devices, alerts, connected, latency };
}
