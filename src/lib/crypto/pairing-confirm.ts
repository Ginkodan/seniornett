import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";

import { encodeBase64Url } from "@/lib/crypto/e2ee";

/**
 * Proof, returned by whoever scans a pairing code, that they held the raw
 * token from the QR image.
 *
 * The server stores only the token's SHA-256, so it cannot compute this value
 * and therefore cannot forge a confirmation. That is what protects the
 * *inviter*: the scanner takes the inviter's key straight off the screen and
 * so cannot be fooled, but the inviter learns the scanner's key through the
 * server and needs some evidence the key really came from the person who
 * scanned. Comparing this MAC supplies it, and a database-level compromise
 * does not.
 */
const CONTEXT = "sn-pair-confirm-v1";

export function pairingConfirmMac(rawToken: string, scannerPublicKey: Uint8Array): string {
  const message = new Uint8Array(CONTEXT.length + scannerPublicKey.length);
  message.set(new TextEncoder().encode(CONTEXT), 0);
  message.set(scannerPublicKey, CONTEXT.length);

  return encodeBase64Url(hmac(sha256, new TextEncoder().encode(rawToken), message));
}

/** Constant-time comparison, so a mismatch leaks nothing through timing. */
export function pairingConfirmMatches(expected: string, actual: string): boolean {
  if (expected.length !== actual.length) {
    return false;
  }

  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ actual.charCodeAt(index);
  }
  return difference === 0;
}
