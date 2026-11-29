import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { randomBytes } from "@noble/ciphers/utils.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";

import { E2eeError } from "@/lib/crypto/e2ee";

/**
 * Client-side encryption for chat attachments.
 *
 * Layout of an `SNA1` frame:
 *
 *   magic      "SNA1"               4 bytes
 *   chunkSize  uint32 big-endian    4 bytes
 *   baseNonce  random              24 bytes
 *   chunk[0..n]                     each ciphertext || 16-byte tag
 *
 * Chunking bounds memory (a 15 MB photo never needs a 30 MB buffer), allows a
 * progress indicator, and keeps pure-JavaScript throughput predictable on a
 * tablet.
 *
 * Two details carry the security of the framing:
 *
 *   - The chunk index is folded into the nonce, so chunks cannot be reordered.
 *   - Whether a chunk is the last one is authenticated, so an attacker cannot
 *     silently truncate a document by dropping trailing chunks while every
 *     remaining chunk still verifies.
 *
 * The content key never reaches the server: it travels inside the sealed
 * message envelope, so the stored bytes are opaque to the operator.
 */

const MAGIC = new Uint8Array([0x53, 0x4e, 0x41, 0x31]); // "SNA1"
const HEADER_BYTES = 32; // magic(4) + chunkSize(4) + baseNonce(24)
const BASE_NONCE_BYTES = 24;
const NONCE_PREFIX_BYTES = 20; // remaining 4 bytes carry the chunk counter
const TAG_BYTES = 16;
const KEY_BYTES = 32;

export const DEFAULT_CHUNK_BYTES = 262_144; // 256 KiB

const HKDF_INFO = new TextEncoder().encode("seniornett-attachment-v1");

export type ProgressCallback = (bytesDone: number, bytesTotal: number) => void;

export function generateContentKey(): Uint8Array {
  return randomBytes(KEY_BYTES);
}

export function encryptAttachment(
  plaintext: Uint8Array,
  contentKey: Uint8Array,
  options: { chunkBytes?: number; onProgress?: ProgressCallback } = {},
): Uint8Array {
  assertContentKey(contentKey);

  const chunkBytes = options.chunkBytes ?? DEFAULT_CHUNK_BYTES;
  if (!Number.isInteger(chunkBytes) || chunkBytes <= 0) {
    throw new E2eeError("Chunk size must be a positive integer.");
  }

  const baseNonce = randomBytes(BASE_NONCE_BYTES);
  const key = deriveFrameKey(contentKey, baseNonce);
  const chunkCount = Math.max(1, Math.ceil(plaintext.length / chunkBytes));

  const frame = new Uint8Array(HEADER_BYTES + plaintext.length + chunkCount * TAG_BYTES);
  frame.set(MAGIC, 0);
  new DataView(frame.buffer, frame.byteOffset).setUint32(MAGIC.length, chunkBytes, false);
  frame.set(baseNonce, MAGIC.length + 4);

  let writeOffset = HEADER_BYTES;
  for (let index = 0; index < chunkCount; index += 1) {
    const start = index * chunkBytes;
    const chunk = plaintext.subarray(start, Math.min(start + chunkBytes, plaintext.length));
    const isLast = index === chunkCount - 1;

    const sealed = xchacha20poly1305(key, chunkNonce(baseNonce, index), chunkAad(index, isLast)).encrypt(chunk);
    frame.set(sealed, writeOffset);
    writeOffset += sealed.length;

    options.onProgress?.(Math.min(start + chunk.length, plaintext.length), plaintext.length);
  }

  return frame;
}

export function decryptAttachment(
  frame: Uint8Array,
  contentKey: Uint8Array,
  options: { onProgress?: ProgressCallback } = {},
): Uint8Array {
  assertContentKey(contentKey);

  if (frame.length < HEADER_BYTES + TAG_BYTES) {
    throw new E2eeError("Attachment frame is too short.");
  }
  if (!MAGIC.every((byte, index) => frame[index] === byte)) {
    throw new E2eeError("Attachment frame has an unexpected format.");
  }

  const chunkBytes = new DataView(frame.buffer, frame.byteOffset).getUint32(MAGIC.length, false);
  if (chunkBytes <= 0) {
    throw new E2eeError("Attachment frame declares an invalid chunk size.");
  }

  const baseNonce = frame.subarray(MAGIC.length + 4, HEADER_BYTES);
  const key = deriveFrameKey(contentKey, baseNonce);

  const body = frame.subarray(HEADER_BYTES);
  const sealedChunkBytes = chunkBytes + TAG_BYTES;
  const chunkCount = Math.ceil(body.length / sealedChunkBytes);

  const parts: Uint8Array[] = [];
  let produced = 0;

  for (let index = 0; index < chunkCount; index += 1) {
    const start = index * sealedChunkBytes;
    const sealed = body.subarray(start, Math.min(start + sealedChunkBytes, body.length));
    const isLast = index === chunkCount - 1;

    // An empty file is one chunk of zero bytes plus its tag, so exactly
    // TAG_BYTES is valid. Anything shorter cannot even carry a tag; anything
    // else that is wrong is caught by the AEAD below.
    if (sealed.length < TAG_BYTES) {
      throw new E2eeError("Attachment frame contains a truncated chunk.");
    }

    let chunk: Uint8Array;
    try {
      chunk = xchacha20poly1305(key, chunkNonce(baseNonce, index), chunkAad(index, isLast)).decrypt(sealed);
    } catch {
      // Covers a wrong key, a tampered chunk, a reordered chunk and a frame
      // whose tail was cut off: dropping the real last chunk makes some
      // earlier chunk claim to be last, and that claim is authenticated.
      throw new E2eeError("Attachment could not be decrypted.");
    }

    parts.push(chunk);
    produced += chunk.length;
    options.onProgress?.(produced, produced);
  }

  const plaintext = new Uint8Array(produced);
  let offset = 0;
  for (const part of parts) {
    plaintext.set(part, offset);
    offset += part.length;
  }

  return plaintext;
}

/**
 * One key for the whole frame, derived from the content key and the frame's
 * own random nonce. Per-chunk separation comes from the counter in the nonce,
 * so no per-chunk key derivation is needed.
 */
function deriveFrameKey(contentKey: Uint8Array, baseNonce: Uint8Array): Uint8Array {
  return hkdf(sha256, contentKey, baseNonce, HKDF_INFO, KEY_BYTES);
}

function chunkNonce(baseNonce: Uint8Array, index: number): Uint8Array {
  const nonce = new Uint8Array(BASE_NONCE_BYTES);
  nonce.set(baseNonce.subarray(0, NONCE_PREFIX_BYTES), 0);
  new DataView(nonce.buffer).setUint32(NONCE_PREFIX_BYTES, index, false);
  return nonce;
}

function chunkAad(index: number, isLast: boolean): Uint8Array {
  return new TextEncoder().encode(`SNA1|${index}|${isLast ? "1" : "0"}`);
}

function assertContentKey(contentKey: Uint8Array): void {
  if (!(contentKey instanceof Uint8Array) || contentKey.length !== KEY_BYTES) {
    throw new E2eeError(`Expected a ${KEY_BYTES}-byte content key.`);
  }
}
