import { describe, expect, test } from "vitest";

import {
  DEFAULT_CHUNK_BYTES,
  decryptAttachment,
  encryptAttachment,
  generateContentKey,
} from "@/lib/crypto/attachment-crypto";
import { E2eeError } from "@/lib/crypto/e2ee";

const contentKey = generateContentKey();

/** Spans three chunks at the default size, so chunk boundaries are exercised. */
function multiChunkPlaintext(): Uint8Array {
  const bytes = new Uint8Array(DEFAULT_CHUNK_BYTES * 2 + 1024);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = index % 251;
  }
  return bytes;
}

describe("attachment framing", () => {
  test("a multi-chunk file round-trips byte for byte", () => {
    const plaintext = multiChunkPlaintext();
    const frame = encryptAttachment(plaintext, contentKey);

    expect(frame.length).toBeGreaterThan(plaintext.length);
    expect(decryptAttachment(frame, contentKey)).toEqual(plaintext);
  });

  test("the ciphertext does not contain the plaintext", () => {
    const marker = new TextEncoder().encode("Kontoauszug 4711");
    const frame = encryptAttachment(marker, contentKey);

    expect(Buffer.from(frame).includes(Buffer.from(marker))).toBe(false);
  });

  test("a wrong content key cannot open the frame", () => {
    const frame = encryptAttachment(multiChunkPlaintext(), contentKey);

    expect(() => decryptAttachment(frame, generateContentKey())).toThrow(E2eeError);
  });

  test("dropping the final chunk is detected", () => {
    // Without the is-last flag in the AAD this would silently truncate the
    // document while every surviving chunk still authenticated.
    const frame = encryptAttachment(multiChunkPlaintext(), contentKey);
    const truncated = frame.subarray(0, frame.length - (DEFAULT_CHUNK_BYTES + 16));

    expect(() => decryptAttachment(truncated, contentKey)).toThrow(E2eeError);
  });

  test("reordering chunks is detected", () => {
    const chunkBytes = 64;
    const plaintext = new Uint8Array(chunkBytes * 3).fill(7);
    const frame = encryptAttachment(plaintext, contentKey, { chunkBytes });

    const header = 32;
    const sealed = chunkBytes + 16;
    const swapped = Uint8Array.from(frame);
    const first = frame.subarray(header, header + sealed);
    const second = frame.subarray(header + sealed, header + sealed * 2);
    swapped.set(second, header);
    swapped.set(first, header + sealed);

    expect(() => decryptAttachment(swapped, contentKey)).toThrow(E2eeError);
  });

  test("an empty file is still a valid frame", () => {
    const frame = encryptAttachment(new Uint8Array(0), contentKey);

    expect(decryptAttachment(frame, contentKey)).toEqual(new Uint8Array(0));
  });

  test("a foreign frame format is refused", () => {
    const frame = encryptAttachment(new Uint8Array([1, 2, 3]), contentKey);
    frame[0] = 0x00;

    expect(() => decryptAttachment(frame, contentKey)).toThrow(E2eeError);
  });
});
