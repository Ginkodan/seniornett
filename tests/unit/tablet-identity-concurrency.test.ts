import { beforeEach, describe, expect, test, vi } from "vitest";

import { ensureTabletDeviceKey } from "@/lib/chat/tablet-identity";

/**
 * The tablet publishes its device key once, on first use.
 *
 * It matters that "once" survives being asked twice at the same moment,
 * because every button that asks is one a shaking hand can double-tap, and the
 * first tap is the slow one -- it is the one that mints the key.
 *
 * A second key published for the same tablet is not a tidiness problem. The
 * server keeps including it as a recipient, while the browser has thrown away
 * the private half, so every message sealed to it is unreadable by anyone from
 * then on.
 */

// Mirrors the constant in src/lib/chat/tablet-identity.ts, which is private.
const STORAGE_KEY = "seniornett.device-key.v1";

function fakeLocalStorage() {
  const entries = new Map<string, string>();
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => void entries.set(key, value),
    removeItem: (key: string) => void entries.delete(key),
    clear: () => entries.clear(),
  };
}

beforeEach(() => {
  vi.stubGlobal("window", { localStorage: fakeLocalStorage() });
});

describe("ensureTabletDeviceKey", () => {
  test("publishes once when two callers race, and both get the same key", async () => {
    let published = 0;
    let release: (() => void) | undefined;
    const inFlight = new Promise<void>((resolve) => {
      release = resolve;
    });

    // Publishing is slow and does not resolve until we say so, which is the
    // window a double tap lands in.
    const publish = vi.fn(async () => {
      published += 1;
      await inFlight;
      return { deviceKeyId: `key-${published}` };
    });

    const first = ensureTabletDeviceKey(publish);
    const second = ensureTabletDeviceKey(publish);

    release?.();
    const [a, b] = await Promise.all([first, second]);

    expect(published).toBe(1);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(a.deviceKeyId).toBe("key-1");
    expect(b.deviceKeyId).toBe("key-1");
    // and the surviving record is the one that was published
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!).deviceKeyId).toBe("key-1");
  });

  test("a failed publish does not wedge the next attempt", async () => {
    const failing = vi.fn(async () => {
      throw new Error("network");
    });
    await expect(ensureTabletDeviceKey(failing)).rejects.toThrow("network");

    // If the rejected promise were cached, one bad moment would leave a tablet
    // that can never pair again.
    const succeeding = vi.fn(async () => ({ deviceKeyId: "key-after-retry" }));
    const record = await ensureTabletDeviceKey(succeeding);

    expect(record.deviceKeyId).toBe("key-after-retry");
    expect(succeeding).toHaveBeenCalledTimes(1);
  });

  test("an already stored key is returned without publishing again", async () => {
    const publish = vi.fn(async () => ({ deviceKeyId: "first" }));
    await ensureTabletDeviceKey(publish);

    const second = vi.fn(async () => ({ deviceKeyId: "second" }));
    const record = await ensureTabletDeviceKey(second);

    expect(second).not.toHaveBeenCalled();
    expect(record.deviceKeyId).toBe("first");
  });
});
