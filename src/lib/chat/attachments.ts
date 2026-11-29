import { createHash, randomUUID } from "node:crypto";

import { ensureE2eeSchema } from "@/lib/chat/e2ee-schema";
import { getPool } from "@/lib/db";
import { ensureBucket, getObject, putObject } from "@/lib/object-storage";
import type { RequestIdentity } from "@/lib/request-auth";

/**
 * Encrypted chat attachments.
 *
 * The server receives an already-encrypted SNA1 frame and stores it as opaque
 * bytes. It never learns the file's name, its type or its contents: all three
 * travel inside the sealed message envelope along with the content key.
 *
 * Deliberately not routed through uploadMediaItem(). That path runs OCR, text
 * extraction and an LLM summary over the bytes and writes the real mime type
 * and filename into media_blobs -- which would burn CPU indexing
 * high-entropy noise while recording exactly the metadata encryption is
 * meant to hide. Chat attachments and the Fotos-und-Papiere album stay
 * separate; moving one into the other is an explicit, visible act.
 */

const BUCKET = process.env.SENIORNETT_MEDIA_S3_BUCKET || "seniornett-media";

export const MAX_ATTACHMENT_BYTES = Number(process.env.SENIORNETT_CHAT_ATTACHMENT_MAX_BYTES || 15 * 1024 * 1024);

/** Unbound uploads are swept after this long, so an abandoned send leaves nothing. */
const ORPHAN_TTL_MINUTES = 60;

export class AttachmentError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "AttachmentError";
    this.code = code;
  }
}

export type StoredAttachment = {
  id: string;
  byteSize: number;
  thumbByteSize: number | null;
  expiresAt: string;
};

export async function storeChatAttachment(
  identity: RequestIdentity,
  input: { blob: Uint8Array; thumb?: Uint8Array },
): Promise<StoredAttachment> {
  await ensureE2eeSchema();

  if (!input.blob?.byteLength) {
    throw new AttachmentError("empty", "Die Datei ist leer.");
  }
  if (input.blob.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new AttachmentError("too_large", "Diese Datei ist zu gross.");
  }

  const pool = getPool();

  // Opportunistic sweep, so no cron job is needed for abandoned uploads.
  await pool.query(
    `DELETE FROM chat_attachments WHERE message_id IS NULL AND expires_at < now()`,
  );

  const id = `att_${randomUUID()}`;
  const objectKey = `chat/${identity.userId}/${id}.bin`;
  const thumbKey = input.thumb?.byteLength ? `chat/${identity.userId}/${id}.thumb.bin` : null;

  await ensureBucket(BUCKET);
  await putObject(BUCKET, objectKey, Buffer.from(input.blob), "application/octet-stream");
  if (thumbKey && input.thumb) {
    await putObject(BUCKET, thumbKey, Buffer.from(input.thumb), "application/octet-stream");
  }

  const { rows } = await pool.query<{ expires_at: string }>(
    `INSERT INTO chat_attachments
       (id, owner_user_id, bucket, object_key, byte_size, ciphertext_sha256,
        thumb_object_key, thumb_byte_size, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(mins => $9))
     RETURNING expires_at::text`,
    [
      id,
      identity.userId,
      BUCKET,
      objectKey,
      input.blob.byteLength,
      createHash("sha256").update(input.blob).digest("hex"),
      thumbKey,
      input.thumb?.byteLength ?? null,
      ORPHAN_TTL_MINUTES,
    ],
  );

  return {
    id,
    byteSize: input.blob.byteLength,
    thumbByteSize: input.thumb?.byteLength ?? null,
    expiresAt: rows[0].expires_at,
  };
}

/**
 * Fetch an attachment's ciphertext.
 *
 * Readable by its owner, or by either party of the message it was sent in.
 * An attachment not yet bound to a message is owner-only, so an id guessed
 * during the upload window still reveals nothing.
 */
export async function readChatAttachment(
  identity: RequestIdentity,
  input: { id: string; variant: "blob" | "thumb" },
): Promise<{ bytes: Buffer; byteSize: number }> {
  await ensureE2eeSchema();

  const { rows } = await getPool().query<{
    bucket: string;
    object_key: string;
    thumb_object_key: string | null;
    byte_size: string;
    thumb_byte_size: string | null;
    allowed: boolean;
  }>(
    `SELECT a.bucket, a.object_key, a.thumb_object_key, a.byte_size::text, a.thumb_byte_size::text,
            (
              a.owner_user_id = $2
              OR EXISTS (
                SELECT 1 FROM chat_messages m
                WHERE m.id = a.message_id
                  AND (m.sender_user_id = $2 OR m.recipient_user_id = $2)
              )
            ) AS allowed
     FROM chat_attachments a
     WHERE a.id = $1`,
    [input.id, identity.userId],
  );

  const row = rows[0];
  if (!row || !row.allowed) {
    // Same answer for missing and forbidden, so ids cannot be probed.
    throw new AttachmentError("not_found", "Diese Datei wurde nicht gefunden.");
  }

  const key = input.variant === "thumb" ? row.thumb_object_key : row.object_key;
  if (!key) {
    throw new AttachmentError("not_found", "Diese Datei wurde nicht gefunden.");
  }

  return {
    bytes: await getObject(row.bucket, key),
    byteSize: Number(input.variant === "thumb" ? row.thumb_byte_size : row.byte_size),
  };
}
