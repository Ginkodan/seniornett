const t = await (await fetch("http://127.0.0.1:9222/json/list")).json();
const ws = new WebSocket(t.find((x) => x.type === "page").webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0;
const ev = async (expr) => { const myId = ++id; const p = new Promise((res) => { const h = (e) => { const m = JSON.parse(e.data); if (m.id === myId) { ws.removeEventListener("message", h); res(m); } }; ws.addEventListener("message", h); }); ws.send(JSON.stringify({ id: myId, method: "Runtime.evaluate", params: { expression: `Promise.resolve(${expr}).then(v => JSON.stringify(v))`, returnByValue: true, awaitPromise: true } })); const r = await p; if (r.result?.exceptionDetails) return "EXC: " + r.result.exceptionDetails.text; return JSON.parse(r.result?.result?.value ?? "null"); };
console.log("BluetoothLe:", await ev(`
  (async () => { const { BluetoothLe } = window.Capacitor.Plugins;
    try { await BluetoothLe.initialize({ androidNeverForLocation: false });
      const e = await BluetoothLe.isEnabled();
      return { enabled: e.value }; }
    catch (e) { return { error: String((e && e.message) || e) }; } })()
`));
console.log("Geolocation with a longer timeout and a cached fix allowed:", await ev(`
  (async () => { const { Geolocation } = window.Capacitor.Plugins;
    try { const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: false, timeout: 30000, maximumAge: 600000 });
      return { lat: pos.coords.latitude.toFixed(4), lng: pos.coords.longitude.toFixed(4) }; }
    catch (e) { return { error: String((e && e.message) || e) }; } })()
`));
ws.close();
