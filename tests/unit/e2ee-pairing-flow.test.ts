import { beforeEach, describe, expect, test, vi } from "vitest";

import { encodeBase64Url, generateDeviceKeyPair } from "@/lib/crypto/e2ee";
import { encodePairingPayload } from "@/lib/crypto/pairing-payload";

const inviter = generateDeviceKeyPair();
const scanner = generateDeviceKeyPair();

const INVITER_USER = "user-parent-001";
const SCANNER_USER = "user-caregiver-001";
const INVITER_KEY_ID = "inviter-key";
const SCANNER_KEY_ID = "scanner-key";

/**
 * State the fake database exposes, so each test can describe the one
 * condition it cares about rather than restating a whole fixture.
 */
type TokenState = {
  ownerUserId: string;
  offeredDeviceKeyId: string;
  usedAt: string | null;
  expired: boolean;
};

let token: TokenState;
let offeredPublicKey: string;
const executed: string[] = [];

vi.mock("@/lib/db", () => ({
  getPool: () => ({
    query: (sql: string) => respond(sql),
    connect: async () => ({
      query: (sql: string) => respond(sql),
      release: () => undefined,
    }),
  }),
}));

vi.mock("@/lib/chat-core", () => ({
  ensureChatRelationship: vi.fn(async (userId: string, contactUserId: string) => {
    executed.push(`relationship:${userId}->${contactUserId}`);
  }),
  isAllowedContact: vi.fn(async () => true),
}));

function respond(sql: string): Promise<{ rows: unknown[]; rowCount: number }> {
  executed.push(sql.trim().split("\n")[0].trim());
  const rows = rowsFor(sql);
  return Promise.resolve({ rows, rowCount: rows.length });
}

function rowsFor(sql: string): unknown[] {
  if (/FROM chat_pairing_tokens/.test(sql) && /FOR UPDATE/.test(sql)) {
    return [
      {
        owner_user_id: token.ownerUserId,
        offered_device_key_id: token.offeredDeviceKeyId,
        used_at: token.usedAt,
        expired: token.expired,
      },
    ];
  }
  if (/SELECT public_key FROM user_device_keys\s+WHERE device_key_id = \$1$/m.test(sql.trim())) {
    return [{ public_key: offeredPublicKey }];
  }
  if (/FROM user_device_keys/.test(sql) && /user_id = \$2/.test(sql)) {
    return [{ public_key: encodeBase64Url(scanner.publicKey) }];
  }
  if (/FROM users/.test(sql)) {
    return [{ user_id: INVITER_USER, display_name: "Heidi", role: "user" }];
  }
  if (/SELECT device_key_id, user_id, public_key/.test(sql)) {
    return [
      {
        device_key_id: INVITER_KEY_ID,
        user_id: INVITER_USER,
        public_key: encodeBase64Url(inviter.publicKey),
        label: "Tablet",
        platform: "web",
        created_at: "2026-11-29T00:00:00Z",
      },
    ];
  }
  return [];
}

function payloadFor(publicKey: Uint8Array = inviter.publicKey): string {
  return encodePairingPayload({
    version: 1,
    publicKey,
    token: encodeBase64Url(new Uint8Array(16).fill(3)),
  });
}

async function redeem(payload = payloadFor()) {
  const { redeemPairingInvite } = await import("@/lib/chat/pairing");
  return redeemPairingInvite(
    { userId: SCANNER_USER, language: "de" },
    { payload, deviceKeyId: SCANNER_KEY_ID, confirm: "confirm-mac" },
  );
}

beforeEach(() => {
  executed.length = 0;
  offeredPublicKey = encodeBase64Url(inviter.publicKey);
  token = { ownerUserId: INVITER_USER, offeredDeviceKeyId: INVITER_KEY_ID, usedAt: null, expired: false };
});

describe("redeeming a pairing code", () => {
  test("makes the two people contacts of each other and returns a safety number", async () => {
    const result = await redeem();

    expect(result.contact.id).toBe(INVITER_USER);
    expect(executed).toContain(`relationship:${SCANNER_USER}->${INVITER_USER}`);
    expect(executed).toContain(`relationship:${INVITER_USER}->${SCANNER_USER}`);
    expect(result.safetyNumber).toMatch(/^\d{4}( \d{4}){4}$/);
  });

  test("marks the token used inside the locked transaction", async () => {
    await redeem();

    expect(executed).toContain("BEGIN");
    expect(executed.some((sql) => sql.startsWith("UPDATE chat_pairing_tokens"))).toBe(true);
    expect(executed).toContain("COMMIT");
  });

  test("a code already redeemed cannot be used again", async () => {
    // The property that actually defeats someone photographing the screen:
    // a stateless signed token would stay valid for its whole lifetime.
    token.usedAt = "2026-11-29T10:00:00Z";

    await expect(redeem()).rejects.toMatchObject({ code: "token_used" });
  });

  test("an expired code is refused", async () => {
    token.expired = true;

    await expect(redeem()).rejects.toMatchObject({ code: "token_expired" });
  });

  test("a code wrapped around a different key is refused", async () => {
    // Someone who intercepted the token cannot pair their own device in the
    // inviter's place: the invite is pinned to the key it was issued for.
    await expect(redeem(payloadFor(scanner.publicKey))).rejects.toMatchObject({ code: "key_mismatch" });
  });

  test("scanning your own code is refused", async () => {
    // Decided from the token's owner now that the QR no longer repeats the
    // user id -- the row is the authority on whose code it is.
    const { redeemPairingInvite } = await import("@/lib/chat/pairing");

    await expect(
      redeemPairingInvite(
        { userId: INVITER_USER, language: "de" },
        { payload: payloadFor(), deviceKeyId: INVITER_KEY_ID, confirm: "x" },
      ),
    ).rejects.toMatchObject({ code: "self_pairing" });
  });

  test("nothing is committed when the code is rejected", async () => {
    token.expired = true;

    await expect(redeem()).rejects.toThrow();
    expect(executed).toContain("ROLLBACK");
    expect(executed).not.toContain("COMMIT");
  });
});
