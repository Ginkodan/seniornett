import { Capacitor } from "@capacitor/core";

/**
 * The five device capabilities, behind one shape.
 *
 * Every probe resolves to a terminal state and never throws, because the UI
 * has to show the user something definite. "Not available on this device" is a
 * first-class result, not an error: the emulator has no Bluetooth radio, and a
 * senior's tablet may have no GPS fix indoors.
 */

export type CapabilityId = "location" | "camera" | "audio" | "wifi" | "bluetooth";

export type CapabilityState =
  | { status: "idle" }
  | { status: "working" }
  | { status: "granted"; detail: string }
  | { status: "denied"; detail: string }
  | { status: "blocked"; detail: string }
  | { status: "unavailable"; detail: string }
  // Permission is fine and the hardware exists; the answer just did not
  // arrive. Distinct from "denied", because the thing to do about it is
  // different and telling someone they were refused when they were not is a
  // small lie the UI should not tell.
  | { status: "no-answer"; detail: string };

/**
 * Every probe gets a deadline.
 *
 * Found on an emulator: BluetoothLe.initialize() never resolves when there is
 * no radio, and a plugin permission request never resolves while a native
 * dialog sits unanswered. Either leaves the card on "Wird geprüft ..." for
 * ever, which is not one of the three states a screen is allowed to be in.
 */
const PROBE_TIMEOUT_MS = 12_000;

async function withDeadline(
  work: () => Promise<CapabilityState>,
  timedOut: CapabilityState,
): Promise<CapabilityState> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(),
      new Promise<CapabilityState>((resolve) => {
        timer = setTimeout(() => resolve(timedOut), PROBE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function isNative(): boolean {
  return Capacitor.isNativePlatform();
}

export async function probeLocation(): Promise<CapabilityState> {
  try {
    const { Geolocation } = await import("@capacitor/geolocation");
    const permission = await Geolocation.requestPermissions();
    if (permission.location === "denied") {
      return { status: "blocked", detail: "Standort ist in den Einstellungen gesperrt." };
    }

    // A recent fix is accepted rather than demanding a fresh one: indoors a
    // tablet can easily take longer than any sensible wait, and the last
    // known position is far more useful than an error.
    const position = await Geolocation.getCurrentPosition({
      enableHighAccuracy: false,
      timeout: 25_000,
      maximumAge: 600_000,
    });
    return {
      status: "granted",
      detail: `${position.coords.latitude.toFixed(4)}, ${position.coords.longitude.toFixed(4)}`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/time/i.test(message)) {
      // Not the same thing as "this device has no GPS", and the advice differs.
      return { status: "no-answer", detail: "Kein Standort gefunden. Versuchen Sie es in der Nähe eines Fensters." };
    }
    return fallback(error, "Standort ist auf diesem Geraet nicht verfuegbar.");
  }
}

export async function probeCamera(): Promise<CapabilityState> {
  try {
    const { Camera } = await import("@capacitor/camera");
    const permission = await Camera.requestPermissions({ permissions: ["camera"] });
    if (permission.camera === "denied") {
      return { status: "blocked", detail: "Kamera ist in den Einstellungen gesperrt." };
    }
    return { status: "granted", detail: "Kamera ist bereit." };
  } catch (error) {
    return fallback(error, "Kamera ist auf diesem Geraet nicht verfuegbar.");
  }
}

/**
 * Recording goes through the WebView's own MediaRecorder rather than a plugin.
 * Capacitor's BridgeWebChromeClient requests RECORD_AUDIO natively when the
 * WebView asks, so the native permission dialog still appears -- and the exact
 * same code path runs in Chromium under test, which a plugin could not offer.
 */
export async function probeAudio(): Promise<CapabilityState> {
  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      return { status: "unavailable", detail: "Aufnahme wird hier nicht unterstuetzt." };
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recorder = new MediaRecorder(stream);
    recorder.start();
    await new Promise((resolve) => setTimeout(resolve, 300));

    const stopped = new Promise<void>((resolve) => {
      recorder.addEventListener("stop", () => resolve(), { once: true });
    });
    recorder.stop();
    await stopped;

    for (const track of stream.getTracks()) {
      track.stop();
    }

    return { status: "granted", detail: "Mikrofon nimmt auf." };
  } catch (error) {
    return fallback(error, "Mikrofon ist nicht verfuegbar.");
  }
}

export async function probeWifi(): Promise<CapabilityState> {
  try {
    const { CapacitorWifi } = await import("@capgo/capacitor-wifi");
    // Android 13+ accepts either NEARBY_WIFI_DEVICES or ACCESS_FINE_LOCATION
    // for a scan. The plugin only ever requests location, and we request it
    // for GPS anyway, so there is nothing extra to ask the user for.
    const permission = await CapacitorWifi.requestPermissions();
    if (permission.location === "denied") {
      return { status: "blocked", detail: "Fuer WLAN-Namen wird die Standortfreigabe gebraucht." };
    }

    await CapacitorWifi.startScan();
    const result = await CapacitorWifi.getAvailableNetworks();
    const count = result.networks?.length ?? 0;
    return count
      ? { status: "granted", detail: `${count} Netzwerke gefunden, z. B. ${result.networks[0].ssid}` }
      : { status: "granted", detail: "Keine Netzwerke in Reichweite." };
  } catch (error) {
    return fallback(error, "WLAN-Suche ist auf diesem Geraet nicht verfuegbar.");
  }
}

export async function probeBluetooth(): Promise<CapabilityState> {
  try {
    const { BleClient } = await import("@capacitor-community/bluetooth-le");
    await BleClient.initialize({ androidNeverForLocation: false });
    const enabled = await BleClient.isEnabled();
    return enabled
      ? { status: "granted", detail: "Bluetooth ist eingeschaltet." }
      : { status: "denied", detail: "Bluetooth ist ausgeschaltet." };
  } catch (error) {
    // The emulator has no Bluetooth radio at all, so this is the expected
    // result there and must read as a clear state rather than a failure.
    return fallback(error, "Bluetooth ist auf diesem Geraet nicht verfuegbar.");
  }
}

export const CAPABILITY_PROBES: Record<CapabilityId, () => Promise<CapabilityState>> = {
  location: () =>
    withDeadline(probeLocation, {
      status: "no-answer",
      detail: "Kein Standort gefunden. Versuchen Sie es in der Nähe eines Fensters.",
    }),
  camera: () =>
    withDeadline(probeCamera, { status: "no-answer", detail: "Die Freigabe wurde nicht beantwortet." }),
  audio: () =>
    withDeadline(probeAudio, { status: "no-answer", detail: "Die Freigabe wurde nicht beantwortet." }),
  wifi: () =>
    withDeadline(probeWifi, { status: "unavailable", detail: "WLAN-Suche hat nicht geantwortet." }),
  bluetooth: () =>
    withDeadline(probeBluetooth, {
      status: "unavailable",
      detail: "Bluetooth ist auf diesem Geraet nicht verfuegbar.",
    }),
};

function fallback(error: unknown, detail: string): CapabilityState {
  const message = error instanceof Error ? error.message : String(error);
  if (/denied|permission/i.test(message)) {
    return { status: "denied", detail: "Die Freigabe wurde abgelehnt." };
  }
  return { status: "unavailable", detail };
}
