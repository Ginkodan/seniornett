import { decodeBase64Url, encodeBase64Url } from "@/lib/crypto/e2ee";

/**
 * The text encoded into a pairing QR code.
 *
 *   SN1:<devicePublicKeyBase64Url>:<tokenBase64Url>
 *
 * The user id is deliberately absent. The token row already records its
 * owner, so carrying the id as well was redundant -- and it broke in
 * production, where real ids are UUIDs rather than the short demo ones and
 * the payload grew past the length that keeps a code scannable.
 *
 * About 70 characters, which fits a version-4 QR at
 * error-correction level M: 37x37 modules, comfortably scannable from arm's
 * length on a bright tablet screen by someone with poor eyesight. Level M
 * rather than H deliberately, because a screen is not a crumpled sticker and
 * the lower version keeps the modules large.
 *
 * The full public key travels in the code rather than a fingerprint. That is
 * the point of scanning: the scanner learns the peer's key over a physical
 * channel, so a malicious or compromised server cannot substitute its own key
 * even if it lies in the key-lookup API. A fingerprint would save twenty-one
 * characters and give that property away.
 */

const PREFIX = "SN1";
const PUBLIC_KEY_BYTES = 32;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** Keeps a QR at version 5; a larger payload would shrink the modules. */
export const MAX_PAIRING_PAYLOAD_LENGTH = 100;

export class PairingPayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PairingPayloadError";
  }
}

export type PairingPayload = {
  version: 1;
  publicKey: Uint8Array;
  /** Single-use invite token, base64url, verified server-side by its hash. */
  token: string;
};

export function encodePairingPayload(payload: PairingPayload): string {
  if (payload.publicKey.length !== PUBLIC_KEY_BYTES) {
    throw new PairingPayloadError(`Public key must be ${PUBLIC_KEY_BYTES} bytes.`);
  }
  if (!payload.token || !BASE64URL.test(payload.token)) {
    throw new PairingPayloadError("Token must be non-empty base64url.");
  }

  const encoded = [PREFIX, encodeBase64Url(payload.publicKey), payload.token].join(":");

  if (encoded.length > MAX_PAIRING_PAYLOAD_LENGTH) {
    throw new PairingPayloadError(
      `Pairing payload is ${encoded.length} characters, over the ${MAX_PAIRING_PAYLOAD_LENGTH} limit that keeps the QR scannable.`,
    );
  }

  return encoded;
}

export function decodePairingPayload(raw: string): PairingPayload {
  const parts = raw.trim().split(":");

  if (parts.length !== 3) {
    throw new PairingPayloadError("Pairing code is not in the expected format.");
  }

  const [prefix, publicKeyRaw, token] = parts;

  if (prefix !== PREFIX) {
    throw new PairingPayloadError(`Unsupported pairing code version: ${prefix}`);
  }
  if (!BASE64URL.test(publicKeyRaw)) {
    throw new PairingPayloadError("Pairing code contains a malformed public key.");
  }
  if (!token || !BASE64URL.test(token)) {
    throw new PairingPayloadError("Pairing code contains a malformed token.");
  }

  const publicKey = decodeBase64Url(publicKeyRaw);
  if (publicKey.length !== PUBLIC_KEY_BYTES) {
    throw new PairingPayloadError("Pairing code contains a public key of the wrong length.");
  }

  return { version: 1, publicKey, token };
}
