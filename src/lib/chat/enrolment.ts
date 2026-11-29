import { createHash, randomUUID } from "node:crypto";

import { signSession } from "@/lib/auth-token";
import { ensureChatRelationship } from "@/lib/chat-core";
import { publishDeviceKey, type DeviceKeyRecord } from "@/lib/chat/device-keys";
import { ensureE2eeSchema } from "@/lib/chat/e2ee-schema";
import { decodeBase64Url, encodeBase64Url, safetyNumber } from "@/lib/crypto/e2ee";
import { decodePairingPayload } from "@/lib/crypto/pairing-payload";
import { getPool } from "@/lib/db";

/**
 * Enrolling a phone.
 *
 * A family member's phone has no account and no password. Instead the senior's
 * tablet -- already trusted, already on the VPN -- shows a single-use code,
 * and scanning it both creates the account and pairs the two people.
 *
 * Chosen over a phone number and an SMS code because it needs no SMS provider,
 * stores no personal data, cannot be enumerated, and reuses the pairing
 * machinery the contact flow already uses. The physical act of scanning is the
 * authorisation, which suits a system used by one family.
 *
 * The weaker case is a code sent by message rather than scanned in person. A
 * ten-minute single-use lifetime bounds it, and both sides can compare the
 * safety number afterwards; the UI says so plainly rather than pretending the
 * two are equivalent.
 */

export class EnrolmentError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "EnrolmentError";
    this.code = code;
  }
}

export type EnrolmentResult = {
  token: string;
  user: { id: string; name: string; language: string };
  deviceKey: DeviceKeyRecord;
  invitedBy: { id: string; name: string };
  safetyNumber: string;
};

export async function enrolDevice(input: {
  payload: string;
  publicKey: string;
  displayName?: string;
  label?: string;
  platform?: string;
}): Promise<EnrolmentResult> {
  await ensureE2eeSchema();

  const payload = decodePairingPayload(input.payload);
  const pool = getPool();
  const client = await pool.connect();

  let newUserId = "";
  let inviterName = "";
  let language = "de";

  try {
    await client.query("BEGIN");

    const { rows: tokenRows } = await client.query<{
      owner_user_id: string;
      offered_device_key_id: string;
      purpose: string;
      label: string;
      used_at: string | null;
      expired: boolean;
    }>(
      `SELECT owner_user_id, offered_device_key_id, purpose, label,
              used_at::text AS used_at, (expires_at <= now()) AS expired
       FROM chat_pairing_tokens
       WHERE token_hash = $1
       FOR UPDATE`,
      [createHash("sha256").update(payload.token, "utf8").digest("hex")],
    );

    const token = tokenRows[0];
    if (!token) {
      throw new EnrolmentError("unknown_token", "Dieser Code ist nicht gueltig.");
    }
    if (token.purpose !== "enrolment") {
      // A contact-pairing code must not be usable to create an account.
      throw new EnrolmentError("wrong_purpose", "Dieser Code ist nicht zum Anmelden gedacht.");
    }
    if (token.used_at) {
      throw new EnrolmentError("token_used", "Dieser Code wurde bereits verwendet.");
    }
    if (token.expired) {
      throw new EnrolmentError("token_expired", "Dieser Code ist abgelaufen.");
    }
    if (token.owner_user_id !== payload.userId) {
      throw new EnrolmentError("payload_mismatch", "Dieser Code passt nicht zur Person.");
    }

    const { rows: offeredRows } = await client.query<{ public_key: string }>(
      `SELECT public_key FROM user_device_keys WHERE device_key_id = $1`,
      [token.offered_device_key_id],
    );
    if (offeredRows[0]?.public_key !== encodeBase64Url(payload.publicKey)) {
      throw new EnrolmentError("key_mismatch", "Dieser Code passt nicht zum Geraet.");
    }

    const { rows: inviterRows } = await client.query<{ display_name: string; language: string }>(
      `SELECT display_name, language FROM users WHERE user_id = $1`,
      [token.owner_user_id],
    );
    if (!inviterRows[0]) {
      throw new EnrolmentError("unknown_user", "Diese Person wurde nicht gefunden.");
    }
    inviterName = inviterRows[0].display_name;
    language = inviterRows[0].language || "de";

    const displayName = (input.displayName ?? token.label ?? "").trim() || "Neue Person";
    newUserId = `user-chat-${randomUUID()}`;

    // No vpn_ip and no local_dev_port: a phone is never on the VPN, so it can
    // never be resolved by the identity API, only by its bearer token.
    await client.query(
      `INSERT INTO users (user_id, username, display_name, language, role, device_id)
       VALUES ($1, $2, $3, $4, 'user', $5)`,
      [newUserId, newUserId, displayName.slice(0, 120), language, `chat-${newUserId}`],
    );

    await client.query(
      `UPDATE chat_pairing_tokens
       SET used_at = now(), used_by_user_id = $2
       WHERE token_hash = $1`,
      [createHash("sha256").update(payload.token, "utf8").digest("hex"), newUserId],
    );

    await client.query("COMMIT");
  } catch (error: unknown) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  const identity = { userId: newUserId, language };

  const deviceKey = await publishDeviceKey(identity, {
    publicKey: input.publicKey,
    label: input.label ?? "Handy",
    platform: input.platform ?? "android",
  });

  await ensureChatRelationship(newUserId, payload.userId, inviterName);
  await ensureChatRelationship(payload.userId, newUserId, null);

  return {
    token: signSession(identity),
    user: { id: newUserId, name: (input.displayName ?? "Neue Person").trim(), language },
    deviceKey,
    invitedBy: { id: payload.userId, name: inviterName },
    safetyNumber: safetyNumber(payload.publicKey, decodeBase64Url(input.publicKey)),
  };
}
