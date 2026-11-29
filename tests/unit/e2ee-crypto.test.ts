import { describe, expect, test } from "vitest";

import {
  E2eeError,
  decodeBase64Url,
  deviceKeyId,
  encodeBase64Url,
  generateDeviceKeyPair,
  messageAad,
  openFromDevice,
  safetyNumber,
  sealToDevice,
  type SealedEnvelope,
} from "@/lib/crypto/e2ee";

const alice = generateDeviceKeyPair();
const bob = generateDeviceKeyPair();
const mallory = generateDeviceKeyPair();

const aad = messageAad({
  senderUserId: "user-parent-001",
  recipientUserId: "user-caregiver-001",
  recipientDeviceKeyId: deviceKeyId(bob.publicKey),
  senderDeviceKeyId: deviceKeyId(alice.publicKey),
});

const plaintext = new TextEncoder().encode("Rezept für Apfelkuchen");

function sealFromAliceToBob(): SealedEnvelope {
  return sealToDevice({
    senderPrivateKey: alice.privateKey,
    senderPublicKey: alice.publicKey,
    recipientPublicKey: bob.publicKey,
    plaintext,
    aad,
  });
}

function openAsBob(envelope: SealedEnvelope, overrides: Partial<Parameters<typeof openFromDevice>[0]> = {}) {
  return openFromDevice({
    recipientPrivateKey: bob.privateKey,
    recipientPublicKey: bob.publicKey,
    senderPublicKey: alice.publicKey,
    envelope,
    aad,
    ...overrides,
  });
}

describe("e2ee message sealing", () => {
  test("the intended recipient recovers the plaintext", () => {
    expect(openAsBob(sealFromAliceToBob())).toEqual(plaintext);
  });

  test("a different recipient key cannot open the envelope", () => {
    expect(() =>
      openAsBob(sealFromAliceToBob(), {
        recipientPrivateKey: mallory.privateKey,
        recipientPublicKey: mallory.publicKey,
      }),
    ).toThrow(E2eeError);
  });

  test("a tampered ciphertext is rejected", () => {
    const envelope = sealFromAliceToBob();
    const bytes = decodeBase64Url(envelope.ct);
    bytes[0] ^= 0x01;

    expect(() => openAsBob({ ...envelope, ct: encodeBase64Url(bytes) })).toThrow(E2eeError);
  });

  test("claiming a different sender fails, so authorship is cryptographic", () => {
    // The key schedule mixes X25519(sender_static, recipient_static). Without
    // the real sender's key the recipient derives a different message key, so
    // the server cannot attribute a message to someone who did not send it.
    expect(() => openAsBob(sealFromAliceToBob(), { senderPublicKey: mallory.publicKey })).toThrow(E2eeError);
  });

  test("re-addressing an envelope to another device fails", () => {
    // The AAD binds the routing metadata, so a captured envelope cannot be
    // replayed into a different conversation or at a different device.
    const reAddressed = messageAad({
      senderUserId: "user-parent-001",
      recipientUserId: "user-caregiver-001",
      recipientDeviceKeyId: deviceKeyId(mallory.publicKey),
      senderDeviceKeyId: deviceKeyId(alice.publicKey),
    });

    expect(() => openAsBob(sealFromAliceToBob(), { aad: reAddressed })).toThrow(E2eeError);
  });

  test("identical plaintext seals to different bytes every time", () => {
    const first = sealFromAliceToBob();
    const second = sealFromAliceToBob();

    expect(first.ephPub).not.toEqual(second.ephPub);
    expect(first.nonce).not.toEqual(second.nonce);
    expect(first.ct).not.toEqual(second.ct);
  });

  test("an unknown envelope version is refused rather than guessed at", () => {
    const envelope = { ...sealFromAliceToBob(), v: 2 } as unknown as SealedEnvelope;

    expect(() => openAsBob(envelope)).toThrow(E2eeError);
  });
});

describe("device identity", () => {
  test("a key id is stable for one key and distinct across keys", () => {
    expect(deviceKeyId(alice.publicKey)).toBe(deviceKeyId(alice.publicKey));
    expect(deviceKeyId(alice.publicKey)).not.toBe(deviceKeyId(bob.publicKey));
  });

  test("a safety number reads the same for both people", () => {
    expect(safetyNumber(alice.publicKey, bob.publicKey)).toBe(safetyNumber(bob.publicKey, alice.publicKey));
    expect(safetyNumber(alice.publicKey, bob.publicKey)).not.toBe(safetyNumber(alice.publicKey, mallory.publicKey));
    expect(safetyNumber(alice.publicKey, bob.publicKey)).toMatch(/^\d{4}( \d{4}){4}$/);
  });

  test("a malformed key is rejected instead of silently truncated", () => {
    expect(() => deviceKeyId(new Uint8Array(16))).toThrow(E2eeError);
  });
});
