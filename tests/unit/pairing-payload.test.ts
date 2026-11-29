import { describe, expect, test } from "vitest";

import { encodeBase64Url, generateDeviceKeyPair } from "@/lib/crypto/e2ee";
import {
  MAX_PAIRING_PAYLOAD_LENGTH,
  PairingPayloadError,
  decodePairingPayload,
  encodePairingPayload,
  type PairingPayload,
} from "@/lib/crypto/pairing-payload";

const device = generateDeviceKeyPair();

const payload: PairingPayload = {
  version: 1,
  userId: "user-caregiver-001",
  publicKey: device.publicKey,
  token: encodeBase64Url(new Uint8Array(16).fill(9)),
};

describe("pairing payload", () => {
  test("round-trips through the QR text", () => {
    const decoded = decodePairingPayload(encodePairingPayload(payload));

    expect(decoded.userId).toBe(payload.userId);
    expect(decoded.token).toBe(payload.token);
    expect(decoded.publicKey).toEqual(payload.publicKey);
  });

  test("stays short enough for a scannable QR code", () => {
    // Guards the thing a future field addition would quietly break: past this
    // length the QR gains a version, the modules shrink, and a senior holding
    // a tablet at arm's length can no longer scan it.
    expect(encodePairingPayload(payload).length).toBeLessThanOrEqual(MAX_PAIRING_PAYLOAD_LENGTH);
  });

  test("refuses to encode an oversized user id rather than emit an unscannable code", () => {
    expect(() => encodePairingPayload({ ...payload, userId: "u".repeat(80) })).toThrow(PairingPayloadError);
  });

  test.each([
    ["a different version prefix", "SN2:user-a:AAAA:BBBB"],
    ["too few fields", "SN1:user-a:AAAA"],
    ["too many fields", "SN1:user-a:AAAA:BBBB:CCCC"],
    ["an empty user id", "SN1::AAAA:BBBB"],
    ["a non-base64url key", "SN1:user-a:not valid!:BBBB"],
    ["an empty token", "SN1:user-a:AAAA:"],
  ])("rejects %s", (_label, raw) => {
    expect(() => decodePairingPayload(raw)).toThrow(PairingPayloadError);
  });

  test("rejects a key of the wrong length", () => {
    const short = encodeBase64Url(new Uint8Array(16).fill(1));

    expect(() => decodePairingPayload(`SN1:user-a:${short}:BBBB`)).toThrow(PairingPayloadError);
  });
});
