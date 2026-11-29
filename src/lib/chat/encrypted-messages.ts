import { isAllowedContact } from "@/lib/chat-core";
import { getActiveDeviceKeys } from "@/lib/chat/device-keys";
import { ensureE2eeSchema } from "@/lib/chat/e2ee-schema";
import type { SealedEnvelope } from "@/lib/crypto/e2ee";
import { getPool } from "@/lib/db";
import type { RequestIdentity } from "@/lib/request-auth";

/**
 * Storing and retrieving end-to-end encrypted messages.
 *
 * The server never sees plaintext: chat_messages.body is empty for these rows
 * and the ciphertext lives in chat_message_envelopes, one row per recipient
 * device. What the server does enforce is addressing -- that the sender is an
 * approved contact, and that every active device of both participants is
 * covered.
 */

export type OutgoingEnvelope = {
  deviceKeyId: string;
  recipientUserId: string;
  envelope: SealedEnvelope;
};

export type StoredEnvelope = {
  messageId: string;
  senderId: string;
  recipientId: string;
  senderDeviceKeyId: string | null;
  timestamp: string;
  envelope: SealedEnvelope;
};

export class EncryptedMessageError extends Error {
  readonly code: string;
  /** Current key list, so a client holding a stale one can retry immediately. */
  readonly deviceKeys?: { deviceKeyId: string; userId: string; publicKey: string }[];

  constructor(code: string, message: string, deviceKeys?: EncryptedMessageError["deviceKeys"]) {
    super(message);
    this.name = "EncryptedMessageError";
    this.code = code;
    this.deviceKeys = deviceKeys;
  }
}

export async function sendEncryptedMessage(
  identity: RequestIdentity,
  input: {
    to: string;
    senderDeviceKeyId: string;
    envelopes: OutgoingEnvelope[];
    attachmentIds?: string[];
  },
): Promise<{ id: string; senderId: string; timestamp: string; deliveredTo: string[] }> {
  await ensureE2eeSchema();

  if (!(await isAllowedContact(identity.userId, input.to))) {
    throw new EncryptedMessageError("not_allowed", "Diese Person ist nicht fuer den Chat freigegeben.");
  }
  if (!input.envelopes?.length) {
    throw new EncryptedMessageError("no_envelopes", "Die Nachricht enthaelt keine Empfaenger.");
  }

  const [recipientKeys, senderKeys] = await Promise.all([
    getActiveDeviceKeys(input.to),
    getActiveDeviceKeys(identity.userId),
  ]);

  const addressable = new Map(
    [...recipientKeys, ...senderKeys].map((key) => [key.deviceKeyId, key.userId] as const),
  );

  for (const item of input.envelopes) {
    const owner = addressable.get(item.deviceKeyId);
    if (!owner) {
      // Either a third party's device or a revoked one. Refusing keeps a
      // client from quietly copying a conversation to an outsider.
      throw new EncryptedMessageError("unknown_device_key", "Ein Geraet in dieser Nachricht ist unbekannt.");
    }
    if (owner !== item.recipientUserId) {
      throw new EncryptedMessageError("device_user_mismatch", "Ein Geraet gehoert zu einer anderen Person.");
    }
  }

  // Every active device must be covered. Without this check a client holding
  // an out-of-date key list would silently fail to deliver to the peer's new
  // tablet, and neither person would see anything wrong.
  const covered = new Set(input.envelopes.map((item) => item.deviceKeyId));
  const missing = [...recipientKeys, ...senderKeys].filter((key) => !covered.has(key.deviceKeyId));
  if (missing.length) {
    throw new EncryptedMessageError(
      "stale_device_keys",
      "Die Geraeteliste ist nicht mehr aktuell.",
      [...recipientKeys, ...senderKeys].map((key) => ({
        deviceKeyId: key.deviceKeyId,
        userId: key.userId,
        publicKey: key.publicKey,
      })),
    );
  }

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");

    const { rows } = await client.query<{ id: string; created_at: string }>(
      `INSERT INTO chat_messages (sender_user_id, recipient_user_id, body, content_type, sender_device_key_id)
       VALUES ($1, $2, '', 'e2ee', $3)
       RETURNING id::text, created_at::text`,
      [identity.userId, input.to, input.senderDeviceKeyId],
    );
    const messageId = rows[0].id;

    for (const item of input.envelopes) {
      await client.query(
        `INSERT INTO chat_message_envelopes (message_id, device_key_id, recipient_user_id, envelope)
         VALUES ($1, $2, $3, $4::jsonb)`,
        [messageId, item.deviceKeyId, item.recipientUserId, JSON.stringify(item.envelope)],
      );
    }

    if (input.attachmentIds?.length) {
      await client.query(
        `UPDATE chat_attachments
         SET message_id = $1, expires_at = NULL
         WHERE id = ANY($2::text[]) AND owner_user_id = $3 AND message_id IS NULL`,
        [messageId, input.attachmentIds, identity.userId],
      );
    }

    await client.query("COMMIT");

    return {
      id: messageId,
      senderId: identity.userId,
      timestamp: rows[0].created_at,
      deliveredTo: input.envelopes.map((item) => item.deviceKeyId),
    };
  } catch (error: unknown) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Envelopes addressed to one of the caller's devices.
 *
 * Used for first load and for catching up after being offline, and as the
 * fallback when a notification was too large to carry its ciphertext inline.
 */
export async function listEnvelopesForDevice(
  identity: RequestIdentity,
  input: { deviceKeyId: string; sinceId?: string; limit?: number },
): Promise<{ envelopes: StoredEnvelope[]; nextSinceId: string | null }> {
  await ensureE2eeSchema();

  const { rows: ownerRows } = await getPool().query<{ user_id: string }>(
    `SELECT user_id FROM user_device_keys WHERE device_key_id = $1`,
    [input.deviceKeyId],
  );
  if (ownerRows[0]?.user_id !== identity.userId) {
    throw new EncryptedMessageError("unknown_device_key", "Dieses Geraet gehoert nicht zu Ihnen.");
  }

  const limit = Math.min(Math.max(Math.floor(input.limit ?? 200), 1), 500);

  const { rows } = await getPool().query<{
    message_id: string;
    sender_user_id: string;
    recipient_user_id: string;
    sender_device_key_id: string | null;
    created_at: string;
    envelope: SealedEnvelope;
  }>(
    `SELECT e.message_id::text,
            m.sender_user_id,
            m.recipient_user_id,
            m.sender_device_key_id,
            m.created_at::text,
            e.envelope
     FROM chat_message_envelopes e
     JOIN chat_messages m ON m.id = e.message_id
     WHERE e.device_key_id = $1
       AND ($2::bigint IS NULL OR e.message_id > $2::bigint)
     ORDER BY e.message_id ASC
     LIMIT $3`,
    [input.deviceKeyId, input.sinceId ?? null, limit],
  );

  return {
    envelopes: rows.map((row) => ({
      messageId: row.message_id,
      senderId: row.sender_user_id,
      recipientId: row.recipient_user_id,
      senderDeviceKeyId: row.sender_device_key_id,
      timestamp: row.created_at,
      envelope: row.envelope,
    })),
    nextSinceId: rows.length ? rows[rows.length - 1].message_id : null,
  };
}
