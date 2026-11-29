import { createDeviceIdentity, type DeviceIdentity } from "@/lib/chat/envelope-client";

/**
 * The tablet's own device key, as held by the browser.
 *
 * One definition, used by both the pairing screen that publishes the key and
 * the chat that decrypts with it. They must agree on the storage key and the
 * encoding or the tablet pairs with one identity and then tries to read its
 * messages with another.
 *
 * The private key lives in localStorage. That is a real limitation, stated
 * plainly: anything able to run script on this origin could read it. The app
 * ships no CSP today, and adding one is the single highest-value hardening
 * left for the browser side.
 */
const STORAGE_KEY = "seniornett.device-key.v1";

type StoredDeviceKey = {
  deviceKeyId: string;
  publicKey: string;
  privateKey: string;
};

export type PublishDeviceKey = (input: { publicKey: string; label?: string }) => Promise<{ deviceKeyId: string }>;

function read(): StoredDeviceKey | null {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<StoredDeviceKey>;
    // A record written before the private key was kept cannot decrypt
    // anything, so it is treated as absent rather than as a usable identity.
    return parsed.deviceKeyId && parsed.publicKey && parsed.privateKey ? (parsed as StoredDeviceKey) : null;
  } catch {
    return null;
  }
}

/** The stored key, or null when this tablet has not been set up yet. */
export function readTabletDeviceKey(): StoredDeviceKey | null {
  return read();
}

/** The stored key paired with the signed-in user, ready to seal and open. */
export function tabletIdentity(userId: string): DeviceIdentity | null {
  const stored = read();
  return stored ? { userId, ...stored } : null;
}

/**
 * The stored key, generating and publishing one on first use.
 *
 * Publishing happens before the key is stored, so a failed publish leaves no
 * local key claiming to be registered with the server.
 */
export async function ensureTabletDeviceKey(publish: PublishDeviceKey): Promise<StoredDeviceKey> {
  const existing = read();
  if (existing) {
    return existing;
  }

  const created = createDeviceIdentity();
  const published = await publish({ publicKey: created.publicKey, label: "Tablet" });
  const record: StoredDeviceKey = {
    deviceKeyId: published.deviceKeyId,
    publicKey: created.publicKey,
    privateKey: created.privateKey,
  };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
  return record;
}
