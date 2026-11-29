import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { randomBytes } from "@noble/ciphers/utils.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";

/**
 * End-to-end encryption for one-to-one chat.
 *
 * Scheme: ephemeral+static X25519 -> HKDF-SHA256 -> XChaCha20-Poly1305.
 *
 *   dh1 = X25519(ephemeral_private, recipient_static_public)
 *   dh2 = X25519(sender_static_private, recipient_static_public)
 *   key = HKDF(ikm = dh1 || dh2, salt = eph_pub || sender_pub || recipient_pub)
 *
 * dh1 gives partial forward secrecy: the ephemeral private key is discarded
 * immediately, so later compromise of the sender's static key does not expose
 * past messages. dh2 gives sender authentication, because only the holder of
 * the sender's static private key can derive the same message key -- that is
 * what makes the QR pairing meaningful, and it costs no extra bytes on the
 * wire and no second keypair.
 *
 * Deliberately not a double ratchet. That needs per-conversation state on
 * every device, prekey bundles and skipped-key caches, and it introduces an
 * undecryptable-message state. For users in their seventies, a message that
 * can never be read again is worse than the threat it would mitigate. The real
 * risks here are a database dump, an object-storage snapshot and an operator
 * reading messages at rest, and a unique per-message key addresses all three.
 *
 * Runs unchanged in Node and in an Android WebView: @noble is pure JavaScript,
 * where crypto.subtle only gained X25519 in Chromium 133 and these are
 * long-lived tablets.
 */

/** Version tag of the sealed envelope format. Bump on any wire change. */
const ENVELOPE_VERSION = 1 as const;

const HKDF_INFO = new TextEncoder().encode("seniornett-e2ee-v1/msg");

/** XChaCha20-Poly1305 nonce length. 192 bits, so random nonces are safe. */
const NONCE_BYTES = 24;

const KEY_BYTES = 32;

export class E2eeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "E2eeError";
  }
}

export type DeviceKeyPair = {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
};

export type SealedEnvelope = {
  v: typeof ENVELOPE_VERSION;
  /** Ephemeral X25519 public key, base64url. */
  ephPub: string;
  /** AEAD nonce, base64url. */
  nonce: string;
  /** Ciphertext with appended Poly1305 tag, base64url. */
  ct: string;
};

export type MessageAadParts = {
  senderUserId: string;
  recipientUserId: string;
  recipientDeviceKeyId: string;
  senderDeviceKeyId: string;
};

export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "="));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export function generateDeviceKeyPair(): DeviceKeyPair {
  const { secretKey, publicKey } = x25519.keygen();
  return { privateKey: secretKey, publicKey };
}

/**
 * Stable short identifier for a device public key: the first 128 bits of its
 * SHA-256, base64url. Short enough for a QR payload and a database key, wide
 * enough that collisions are not a concern.
 */
export function deviceKeyId(publicKey: Uint8Array): string {
  assertKeyLength(publicKey, "public key");
  return encodeBase64Url(sha256(publicKey)).slice(0, 22);
}

/**
 * Twenty digits in five groups of four, derived from both public keys and
 * independent of their order, so two people reading it aloud always see the
 * same number.
 *
 * Signal uses sixty digits. Twenty (about 2^66) is a deliberate trade for a
 * number an eighty-year-old will actually compare; twelve would be grindable,
 * twenty is not.
 */
export function safetyNumber(a: Uint8Array, b: Uint8Array): string {
  assertKeyLength(a, "public key");
  assertKeyLength(b, "public key");

  const [first, second] = compareBytes(a, b) <= 0 ? [a, b] : [b, a];
  const digest = sha256(concatBytes(first, second));

  let digits = "";
  for (let index = 0; digits.length < 20; index += 1) {
    digits += (digest[index % digest.length] % 10).toString();
  }

  return (digits.match(/.{4}/g) ?? []).join(" ");
}

/**
 * Additional authenticated data binding an envelope to one conversation and
 * one device pair, so the server cannot re-address a captured envelope to a
 * different recipient or a different device of the same user.
 */
export function messageAad(parts: MessageAadParts): Uint8Array {
  return new TextEncoder().encode(
    [
      "v1",
      parts.senderUserId,
      parts.recipientUserId,
      parts.recipientDeviceKeyId,
      parts.senderDeviceKeyId,
    ].join("|"),
  );
}

export function sealToDevice(args: {
  senderPrivateKey: Uint8Array;
  senderPublicKey: Uint8Array;
  recipientPublicKey: Uint8Array;
  plaintext: Uint8Array;
  aad: Uint8Array;
}): SealedEnvelope {
  assertKeyLength(args.senderPrivateKey, "sender private key");
  assertKeyLength(args.senderPublicKey, "sender public key");
  assertKeyLength(args.recipientPublicKey, "recipient public key");

  const ephemeral = x25519.keygen();
  const key = deriveMessageKey({
    dh1: x25519.getSharedSecret(ephemeral.secretKey, args.recipientPublicKey),
    dh2: x25519.getSharedSecret(args.senderPrivateKey, args.recipientPublicKey),
    ephemeralPublicKey: ephemeral.publicKey,
    senderPublicKey: args.senderPublicKey,
    recipientPublicKey: args.recipientPublicKey,
  });

  const nonce = randomBytes(NONCE_BYTES);
  const ciphertext = xchacha20poly1305(key, nonce, args.aad).encrypt(args.plaintext);

  return {
    v: ENVELOPE_VERSION,
    ephPub: encodeBase64Url(ephemeral.publicKey),
    nonce: encodeBase64Url(nonce),
    ct: encodeBase64Url(ciphertext),
  };
}

export function openFromDevice(args: {
  recipientPrivateKey: Uint8Array;
  recipientPublicKey: Uint8Array;
  senderPublicKey: Uint8Array;
  envelope: SealedEnvelope;
  aad: Uint8Array;
}): Uint8Array {
  assertKeyLength(args.recipientPrivateKey, "recipient private key");
  assertKeyLength(args.recipientPublicKey, "recipient public key");
  assertKeyLength(args.senderPublicKey, "sender public key");

  if (args.envelope?.v !== ENVELOPE_VERSION) {
    throw new E2eeError(`Unsupported envelope version: ${String(args.envelope?.v)}`);
  }

  const ephemeralPublicKey = decodeBase64Url(args.envelope.ephPub);
  const nonce = decodeBase64Url(args.envelope.nonce);
  const ciphertext = decodeBase64Url(args.envelope.ct);

  if (ephemeralPublicKey.length !== KEY_BYTES) {
    throw new E2eeError("Ephemeral public key has the wrong length.");
  }
  if (nonce.length !== NONCE_BYTES) {
    throw new E2eeError("Nonce has the wrong length.");
  }

  const key = deriveMessageKey({
    dh1: x25519.getSharedSecret(args.recipientPrivateKey, ephemeralPublicKey),
    dh2: x25519.getSharedSecret(args.recipientPrivateKey, args.senderPublicKey),
    ephemeralPublicKey,
    senderPublicKey: args.senderPublicKey,
    recipientPublicKey: args.recipientPublicKey,
  });

  try {
    return xchacha20poly1305(key, nonce, args.aad).decrypt(ciphertext);
  } catch {
    // Authentication failure. Deliberately opaque: a wrong key, a tampered
    // ciphertext, a mismatched AAD and a forged sender are indistinguishable
    // to the caller, and that is the correct behaviour for an AEAD.
    throw new E2eeError("Message could not be decrypted.");
  }
}

/**
 * Both sides must derive the same key from the same inputs, so the ECDH
 * results are placed in a fixed order and both static public keys go into the
 * salt. Binding both identities rules out key-confusion and unknown-key-share
 * attacks, where an envelope is replayed as if addressed to someone else.
 *
 * The sender computes dh2 as X25519(sender_private, recipient_public) and the
 * recipient as X25519(recipient_private, sender_public); X25519 is symmetric,
 * so these agree.
 */
function deriveMessageKey(args: {
  dh1: Uint8Array;
  dh2: Uint8Array;
  ephemeralPublicKey: Uint8Array;
  senderPublicKey: Uint8Array;
  recipientPublicKey: Uint8Array;
}): Uint8Array {
  return hkdf(
    sha256,
    concatBytes(args.dh1, args.dh2),
    concatBytes(args.ephemeralPublicKey, args.senderPublicKey, args.recipientPublicKey),
    HKDF_INFO,
    KEY_BYTES,
  );
}

function assertKeyLength(value: Uint8Array, label: string): void {
  if (!(value instanceof Uint8Array) || value.length !== KEY_BYTES) {
    throw new E2eeError(`Expected a ${KEY_BYTES}-byte ${label}.`);
  }
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    if (a[index] !== b[index]) {
      return a[index] - b[index];
    }
  }
  return a.length - b.length;
}
