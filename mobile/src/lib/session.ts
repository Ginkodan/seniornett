/**
 * The bearer session and this device's identity key.
 *
 * Both live in the same store because they are acquired together during
 * enrolment and must be cleared together on sign-out: a session without its
 * key could read nothing, and a key without its session could reach nothing.
 */

export type StoredSession = {
  token: string;
  userId: string;
  language: string;
  deviceKeyId: string;
  /** base64url, 32 bytes. */
  publicKey: string;
  /** base64url, 32 bytes. Never leaves this device. */
  privateKey: string;
};

export interface SessionStore {
  get(): Promise<StoredSession | null>;
  set(session: StoredSession): Promise<void>;
  clear(): Promise<void>;
}

const STORAGE_KEY = "seniornett.session.v1";

/**
 * Web/WebView implementation. On a native build this is replaced by
 * EncryptedSharedPreferences through the secure-storage adapter; the interface
 * is the seam that keeps the rest of the app from caring which it is.
 */
export function createLocalSessionStore(storage: Storage): SessionStore {
  return {
    async get() {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) {
        return null;
      }
      try {
        const parsed: unknown = JSON.parse(raw);
        return isSession(parsed) ? parsed : null;
      } catch {
        // A corrupt entry is indistinguishable from no entry for our purposes,
        // and recovering by re-enrolling is better than crashing at startup.
        return null;
      }
    },
    async set(session) {
      storage.setItem(STORAGE_KEY, JSON.stringify(session));
    },
    async clear() {
      storage.removeItem(STORAGE_KEY);
    },
  };
}

function isSession(value: unknown): value is StoredSession {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.token === "string" &&
    typeof candidate.userId === "string" &&
    typeof candidate.deviceKeyId === "string" &&
    typeof candidate.publicKey === "string" &&
    typeof candidate.privateKey === "string"
  );
}
