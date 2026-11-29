import { execFileSync } from "node:child_process";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

/**
 * What only a real Android build can prove.
 *
 * Layout, wording, accessibility and the chat logic are covered far faster in
 * Chromium and in Node, so none of that is repeated here. This file asserts
 * the handful of things a browser physically cannot: that the APK installs,
 * that it launches, that Capacitor's bridge is live, and that the plugins
 * behind the promised capabilities are registered in the native runtime.
 *
 *   emulator -avd seniornett-tablet -no-window &
 *   RUN_ANDROID_TESTS=true npx vitest run tests/device
 *
 * CDP is spoken directly rather than through Playwright's connectOverCDP:
 * that helper issues Browser.setDownloadBehavior during attach, which Android
 * WebView does not implement, so it cannot attach at all.
 */
const shouldRun = process.env.RUN_ANDROID_TESTS === "true";
const describeDevice = shouldRun ? describe : describe.skip;

const PACKAGE = "ch.seniornett.chat";
const ANDROID_HOME = process.env.ANDROID_HOME ?? "/opt/homebrew/share/android-commandlinetools";
const ADB = `${ANDROID_HOME}/platform-tools/adb`;
const APK = "mobile/android/app/build/outputs/apk/debug/app-debug.apk";
const CDP_PORT = 9222;

function adb(...args: string[]): string {
  return execFileSync(ADB, args, { encoding: "utf8" }).trim();
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let socket: WebSocket | undefined;
let nextId = 1;

/** Evaluates an expression inside the app's WebView and returns its value. */
async function evaluate<T>(expression: string): Promise<T> {
  if (!socket) {
    throw new Error("Not attached to the WebView.");
  }

  const id = nextId++;
  const result = await new Promise<{ result?: { result?: { value?: string } } }>((resolve) => {
    const onMessage = (event: MessageEvent): void => {
      const message = JSON.parse(String(event.data)) as { id?: number };
      if (message.id === id) {
        socket?.removeEventListener("message", onMessage);
        resolve(message as { result?: { result?: { value?: string } } });
      }
    };
    socket!.addEventListener("message", onMessage);
    socket!.send(
      JSON.stringify({
        id,
        method: "Runtime.evaluate",
        params: { expression: `JSON.stringify(${expression})`, returnByValue: true, awaitPromise: true },
      }),
    );
  });

  return JSON.parse(result.result?.result?.value ?? "null") as T;
}

describeDevice("android app on a device", () => {
  beforeAll(async () => {
    adb("install", "-r", APK);
    adb("shell", "am", "force-stop", PACKAGE);
    adb("shell", "am", "start", "-n", `${PACKAGE}/.MainActivity`);

    let pid = "";
    for (let attempt = 0; attempt < 30 && !pid; attempt += 1) {
      await wait(1000);
      pid = adb("shell", "pidof", PACKAGE).trim();
    }
    expect(pid, "the app process should be running").not.toBe("");

    adb("forward", "--remove-all");
    adb("forward", `tcp:${CDP_PORT}`, `localabstract:webview_devtools_remote_${pid}`);

    for (let attempt = 0; attempt < 30 && !socket; attempt += 1) {
      await wait(1000);
      try {
        const targets = (await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json()) as {
          type: string;
          webSocketDebuggerUrl: string;
        }[];
        const page = targets.find((target) => target.type === "page");
        if (!page) {
          continue;
        }
        const candidate = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise<void>((resolve, reject) => {
          candidate.addEventListener("open", () => resolve(), { once: true });
          candidate.addEventListener("error", () => reject(new Error("socket error")), { once: true });
        });
        socket = candidate;
      } catch {
        // The debugging socket appears a moment after the process does.
      }
    }
    expect(socket, "should attach to the app's WebView").toBeDefined();
  }, 180_000);

  afterAll(() => {
    socket?.close();
  });

  test("runs as a native Capacitor app in a secure context", async () => {
    const state = await evaluate<{ native: boolean; url: string }>(
      "({ native: window.Capacitor?.isNativePlatform?.() === true, url: location.href })",
    );

    expect(state.native).toBe(true);
    // https, not a custom scheme: getUserMedia and WebRTC both require a
    // secure context, and custom schemes break routing on WebView 117+.
    expect(state.url.startsWith("https://localhost")).toBe(true);
  }, 60_000);

  test("every promised capability is backed by a registered plugin", async () => {
    const plugins = await evaluate<string[]>("Object.keys(window.Capacitor?.Plugins ?? {})");

    // Audio is deliberately absent: recording goes through the WebView's own
    // MediaRecorder, so the identical code path is testable in Chromium.
    for (const plugin of ["Geolocation", "Camera", "CapacitorWifi", "BluetoothLe"]) {
      expect(plugins, `${plugin} should be registered`).toContain(plugin);
    }
  }, 60_000);

  test("the first screen renders and nothing was blocked as cleartext", async () => {
    const view = await evaluate<{ heading: string | null; scanButton: boolean }>(
      `({
        heading: document.querySelector("h1")?.textContent ?? null,
        scanButton: [...document.querySelectorAll("button")].some((b) => /Code scannen/i.test(b.textContent ?? "")),
      })`,
    );

    expect(view.heading).toContain("SeniorNett");
    expect(view.scanButton).toBe(true);
    expect(adb("logcat", "-d", "-t", "500")).not.toContain("ERR_CLEARTEXT_NOT_PERMITTED");
  }, 60_000);
});
