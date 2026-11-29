import { createHash, randomBytes } from "node:crypto";

import { ensureChatRelationship } from "@/lib/chat-core";
import { getActiveDeviceKeys, type DeviceKeyRecord } from "@/lib/chat/device-keys";
import { ensureE2eeSchema } from "@/lib/chat/e2ee-schema";
import { decodeBase64Url, encodeBase64Url, safetyNumber } from "@/lib/crypto/e2ee";
import { decodePairingPayload, encodePairingPayload } from "@/lib/crypto/pairing-payload";
import { getPool } from "@/lib/db";
import type { RequestIdentity } from "@/lib/request-auth";

/**
 * Adding a contact by scanning a QR code.
 *
 * The invite carries the inviter's full public key, so the scanner never has
 * to trust the server for it. The token is single-use with a short lifetime,
 * which is what actually defeats someone photographing the screen over a
 * shoulder: a stateless signed token would stay valid for its whole lifetime
 * and could be redeemed repeatedly.
 */

export const DEFAULT_PAIRING_TTL_SECONDS = 600;
const MAX_LIVE_INVITES = 10;

export type PairingPurpose = "contact" | "enrolment";

export type PairingInvite = {
  token: string;
  payload: string;
  expiresAt: string;
  purpose: PairingPurpose;
};

export type PairingResult = {
  contact: { id: string; name: string; role: string };
  deviceKeys: DeviceKeyRecord[];
  safetyNumber: string;
};

export class PairingError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "PairingError";
    this.code = code;
  }
}

export async function createPairingInvite(
  identity: RequestIdentity,
  input: { deviceKeyId: string; label?: string; ttlSeconds?: number; purpose?: PairingPurpose },
): Promise<PairingInvite> {
  await ensureE2eeSchema();

  const pool = getPool();
  const purpose: PairingPurpose = input.purpose === "enrolment" ? "enrolment" : "contact";

  const { rows: keyRows } = await pool.query<{ public_key: string }>(
    `SELECT public_key FROM user_device_keys
     WHERE device_key_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
    [input.deviceKeyId, identity.userId],
  );
  if (!keyRows[0]) {
    throw new PairingError("unknown_device_key", "Dieses Geraet ist nicht registriert.");
  }

  const { rows: liveRows } = await pool.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM chat_pairing_tokens
     WHERE owner_user_id = $1 AND used_at IS NULL AND expires_at > now()`,
    [identity.userId],
  );
  if (Number(liveRows[0]?.count ?? "0") >= MAX_LIVE_INVITES) {
    throw new PairingError("too_many_invites", "Es sind bereits zu viele Codes offen.");
  }

  const rawToken = encodeBase64Url(randomBytes(16));
  const ttlSeconds = clampTtl(input.ttlSeconds);

  const { rows } = await pool.query<{ expires_at: string }>(
    `INSERT INTO chat_pairing_tokens
       (token_hash, owner_user_id, offered_device_key_id, purpose, label, expires_at)
     VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6))
     RETURNING expires_at::text`,
    [hashToken(rawToken), identity.userId, input.deviceKeyId, purpose, (input.label ?? "").slice(0, 120), ttlSeconds],
  );

  return {
    token: rawToken,
    payload: encodePairingPayload({
      version: 1,
      userId: identity.userId,
      publicKey: decodeBase64Url(keyRows[0].public_key),
      token: rawToken,
    }),
    expiresAt: rows[0].expires_at,
    purpose,
  };
}

/**
 * Redeem a scanned code: verify the invite, publish the scanner's key, and
 * make the two people contacts of each other.
 *
 * The whole thing runs in one transaction with the token row locked, so two
 * concurrent scans of the same code cannot both succeed.
 */
export async function redeemPairingInvite(
  identity: RequestIdentity,
  input: { payload: string; deviceKeyId: string; confirm: string },
): Promise<PairingResult> {
  await ensureE2eeSchema();

  const payload = decodePairingPayload(input.payload);

  if (payload.userId === identity.userId) {
    throw new PairingError("self_pairing", "Dieser Code gehoert zu Ihrem eigenen Geraet.");
  }

  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const { rows: tokenRows } = await client.query<{
      owner_user_id: string;
      offered_device_key_id: string;
      used_at: string | null;
      expired: boolean;
    }>(
      `SELECT owner_user_id, offered_device_key_id, used_at::text AS used_at,
              (expires_at <= now()) AS expired
       FROM chat_pairing_tokens
       WHERE token_hash = $1
       FOR UPDATE`,
      [hashToken(payload.token)],
    );

    const token = tokenRows[0];
    if (!token) {
      throw new PairingError("unknown_token", "Dieser Code ist nicht gueltig.");
    }
    if (token.used_at) {
      throw new PairingError("token_used", "Dieser Code wurde bereits verwendet.");
    }
    if (token.expired) {
      throw new PairingError("token_expired", "Dieser Code ist abgelaufen.");
    }
    if (token.owner_user_id !== payload.userId) {
      throw new PairingError("payload_mismatch", "Dieser Code passt nicht zur Person.");
    }

    // The key in the QR must be the key the invite was issued for. Without
    // this, an intercepted token could be wrapped around an attacker's key.
    const { rows: offeredRows } = await client.query<{ public_key: string }>(
      `SELECT public_key FROM user_device_keys WHERE device_key_id = $1`,
      [token.offered_device_key_id],
    );
    if (offeredRows[0]?.public_key !== encodeBase64Url(payload.publicKey)) {
      throw new PairingError("key_mismatch", "Dieser Code passt nicht zum Geraet.");
    }

    const { rows: scannerRows } = await client.query<{ public_key: string }>(
      `SELECT public_key FROM user_device_keys
       WHERE device_key_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
      [input.deviceKeyId, identity.userId],
    );
    if (!scannerRows[0]) {
      throw new PairingError("unknown_device_key", "Dieses Geraet ist nicht registriert.");
    }

    const { rows: contactRows } = await client.query<{
      user_id: string;
      display_name: string;
      role: string;
    }>(`SELECT user_id, display_name, role FROM users WHERE user_id = $1`, [payload.userId]);
    const contact = contactRows[0];
    if (!contact) {
      throw new PairingError("unknown_user", "Diese Person wurde nicht gefunden.");
    }

    await client.query(
      `UPDATE chat_pairing_tokens
       SET used_at = now(), used_by_user_id = $2, confirm_mac = $3
       WHERE token_hash = $1`,
      [hashToken(payload.token), identity.userId, input.confirm],
    );

    await client.query("COMMIT");

    // Outside the transaction: ensureChatRelationship runs its own schema
    // guard and would otherwise nest DDL inside the lock.
    await ensureChatRelationship(identity.userId, contact.user_id, contact.display_name);
    await ensureChatRelationship(contact.user_id, identity.userId, null);

    return {
      contact: { id: contact.user_id, name: contact.display_name, role: contact.role },
      deviceKeys: await getActiveDeviceKeys(contact.user_id),
      safetyNumber: safetyNumber(payload.publicKey, decodeBase64Url(scannerRows[0].public_key)),
    };
  } catch (error: unknown) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Lets the inviter see that their code was redeemed, and by whom, so the
 * confirmation MAC can be checked against the scanner's key.
 */
export async function getPairingStatus(
  identity: RequestIdentity,
  rawToken: string,
): Promise<{ state: "pending" | "used" | "expired"; peerUserId: string | null; confirm: string | null }> {
  await ensureE2eeSchema();

  const { rows } = await getPool().query<{
    used_by_user_id: string | null;
    confirm_mac: string | null;
    used_at: string | null;
    expired: boolean;
  }>(
    `SELECT used_by_user_id, confirm_mac, used_at::text AS used_at, (expires_at <= now()) AS expired
     FROM chat_pairing_tokens
     WHERE token_hash = $1 AND owner_user_id = $2`,
    [hashToken(rawToken), identity.userId],
  );

  const row = rows[0];
  if (!row) {
    throw new PairingError("unknown_token", "Dieser Code ist nicht gueltig.");
  }

  if (row.used_at) {
    return { state: "used", peerUserId: row.used_by_user_id, confirm: row.confirm_mac };
  }
  return { state: row.expired ? "expired" : "pending", peerUserId: null, confirm: null };
}

function hashToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

function clampTtl(value: number | undefined): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_PAIRING_TTL_SECONDS;
  }
  return Math.min(Math.max(Math.floor(value as number), 60), 3600);
}
