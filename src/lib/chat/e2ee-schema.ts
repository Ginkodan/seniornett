import { getPool } from "@/lib/db";

/**
 * Tables backing end-to-end encrypted chat.
 *
 * Memoised deliberately. The social hub re-fetches its whole bootstrap every
 * three seconds across three replicas, and the existing ensureChatSchema()
 * issues its DDL on every one of those calls. Running this one once per
 * process keeps that from getting worse.
 */
let ensured: Promise<void> | undefined;

export function ensureE2eeSchema(): Promise<void> {
  if (!ensured) {
    ensured = runDdl().catch((error: unknown) => {
      // Clear the cache so a transient failure (a replica racing the
      // migration initContainer, say) is retried rather than poisoning the
      // process for its lifetime.
      ensured = undefined;
      throw error;
    });
  }
  return ensured;
}

async function runDdl(): Promise<void> {
  const pool = getPool();

  // One row per device, not per user: a user may hold a tablet and a phone,
  // and every active device needs its own copy of each message. Revocation
  // sets revoked_at and never deletes, because chat_message_envelopes
  // cascades from here and removing a key would destroy readable history.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_device_keys (
      device_key_id text PRIMARY KEY,
      user_id text NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      public_key text NOT NULL,
      label text NOT NULL DEFAULT '',
      platform text NOT NULL DEFAULT 'web'
        CHECK (platform IN ('web', 'android', 'ios', 'unknown')),
      created_at timestamptz NOT NULL DEFAULT now(),
      last_seen_at timestamptz NOT NULL DEFAULT now(),
      revoked_at timestamptz,
      UNIQUE (user_id, public_key)
    )
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS user_device_keys_user_active_idx
      ON user_device_keys (user_id) WHERE revoked_at IS NULL
  `);

  // Only the SHA-256 of the token is stored, so a database dump cannot be
  // used to redeem an outstanding invite, and the confirmation HMAC the
  // redeemer returns (keyed by the raw token) cannot be forged from it either.
  // offered_device_key_id pins the invite to the key the inviter published, so
  // an intercepted token cannot be wrapped around somebody else's key.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS chat_pairing_tokens (
      token_hash text PRIMARY KEY,
      owner_user_id text NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      offered_device_key_id text NOT NULL REFERENCES user_device_keys(device_key_id) ON DELETE CASCADE,
      purpose text NOT NULL DEFAULT 'contact'
        CHECK (purpose IN ('contact', 'enrolment')),
      label text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      used_at timestamptz,
      used_by_user_id text REFERENCES users(user_id) ON DELETE SET NULL,
      confirm_mac text
    )
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS chat_pairing_tokens_owner_idx
      ON chat_pairing_tokens (owner_user_id, expires_at DESC)
  `);

  // One row per recipient device. This is why envelopes are a table and not a
  // column on chat_messages: a single logical message fans out to every active
  // device of both participants.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS chat_message_envelopes (
      message_id bigint NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
      device_key_id text NOT NULL REFERENCES user_device_keys(device_key_id) ON DELETE CASCADE,
      recipient_user_id text NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      envelope jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (message_id, device_key_id)
    )
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS chat_message_envelopes_device_idx
      ON chat_message_envelopes (device_key_id, message_id DESC)
  `);

  // message_id is nullable because an attachment must be uploaded before the
  // message that carries its content key can be composed. Unbound rows are
  // swept by expires_at.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS chat_attachments (
      id text PRIMARY KEY,
      owner_user_id text NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      bucket text NOT NULL,
      object_key text NOT NULL,
      byte_size bigint NOT NULL,
      ciphertext_sha256 text NOT NULL,
      message_id bigint REFERENCES chat_messages(id) ON DELETE CASCADE,
      thumb_object_key text,
      thumb_byte_size bigint,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz,
      UNIQUE (bucket, object_key)
    )
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS chat_attachments_message_idx
      ON chat_attachments (message_id)
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS chat_attachments_orphan_idx
      ON chat_attachments (expires_at) WHERE message_id IS NULL
  `);

  // The users table was written when every user was a tablet on the VPN, so
  // wireguard_pub_key and vpn_ip are NOT NULL. A phone enrolled through a QR
  // code has neither and never will. Postgres permits many NULLs under a
  // UNIQUE constraint, so relaxing these costs nothing and is what lets a
  // non-VPN account exist at all.
  await pool.query(`ALTER TABLE users ALTER COLUMN wireguard_pub_key DROP NOT NULL`);
  await pool.query(`ALTER TABLE users ALTER COLUMN vpn_ip DROP NOT NULL`);

  // Additive: existing rows keep content_type 'plaintext'. Encrypted rows
  // store '' in body and carry their ciphertext in chat_message_envelopes.
  await pool.query(`
    ALTER TABLE chat_messages
      ADD COLUMN IF NOT EXISTS content_type text NOT NULL DEFAULT 'plaintext',
      ADD COLUMN IF NOT EXISTS sender_device_key_id text
  `);

  // ADD CONSTRAINT has no IF NOT EXISTS, so guard it to stay re-runnable.
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chat_messages_content_type_check'
      ) THEN
        ALTER TABLE chat_messages
          ADD CONSTRAINT chat_messages_content_type_check
          CHECK (content_type IN ('plaintext', 'e2ee'));
      END IF;
    END $$
  `);

  // A ringing call, held just long enough to be answered.
  //
  // pg_notify alone cannot ring the tablet: the intranet blocks /api/, so the
  // tablet has no event stream and asks instead. A transient notification
  // would simply be missed. Keeping the invite also means a phone whose radio
  // dropped for two seconds still finds the call waiting.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS chat_call_invites (
      room text PRIMARY KEY,
      from_user_id text NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      to_user_id text NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      url text NOT NULL,
      state text NOT NULL DEFAULT 'ringing',
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS chat_call_invites_callee_idx
      ON chat_call_invites (to_user_id, created_at DESC)
  `);
}
