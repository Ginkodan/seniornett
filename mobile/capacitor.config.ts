import type { CapacitorConfig } from "@capacitor/cli";

// CAP_SERVER_URL is set only for local emulator hot-reload:
//   CAP_SERVER_URL=http://10.0.2.2:5177 npx cap sync android
// Release and CI builds leave it unset, so the APK always loads the bundle it
// ships with. Capacitor's own documentation is explicit that server.url is a
// live-reload facility and not for production.
const devServerUrl = process.env.CAP_SERVER_URL?.trim();

const config: CapacitorConfig = {
  appId: "ch.seniornett.chat",
  appName: "SeniorNett Chat",
  webDir: "dist",
  server: {
    // Must stay https: custom schemes cannot change the URL path as of
    // WebView 117, which breaks routing. https://localhost is also a secure
    // context, which getUserMedia and WebRTC require.
    androidScheme: "https",
    hostname: "localhost",
    ...(devServerUrl ? { url: devServerUrl, cleartext: true } : {}),
  },
  android: {
    // Only while pointing at a local http dev server.
    allowMixedContent: Boolean(devServerUrl),
    // Lets the emulator tests drive the WebView over CDP.
    webContentsDebuggingEnabled: true,
  },
  plugins: {
    // Keep fetch/XHR on the WebView network stack so CORS and TLS behave the
    // same as they do in the browser tests.
    CapacitorHttp: { enabled: false },
  },
};

export default config;
