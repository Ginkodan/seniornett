import { isAllowedContact } from "@/lib/chat-core";
import { ensureE2eeSchema } from "@/lib/chat/e2ee-schema";
import { decodeBase64Url, deviceKeyId } from "@/lib/crypto/e2ee";
import { getPool } from "@/lib/db";
import type { RequestIdentity } from "@/lib/request-auth";

export type DevicePlatform = "web" | "android" | "ios" | "unknown";

export type DeviceKeyRecord = {
  deviceKeyId: string;
  userId: string;
  publicKey: string;
  label: string;
  platform: DevicePlatform;
  createdAt: string;
};

export class DeviceKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DeviceKeyError";
  }
}

const PUBLIC_KEY_BYTES = 32;
const PLATFORMS: readonly DevicePlatform[] = ["web", "android", "ios", "unknown"];

type DeviceKeyRow = {
  device_key_id: string;
  user_id: string;
  public_key: string;
  label: string;
  platform: string;
  created_at: string;
};

/**
 * Register a device's public key for the calling user.
 *
 * The identifier is always recomputed from the key rather than trusted from
 * the client, so a device cannot claim an id belonging to another key and
 * have messages routed to it.
 */
export async function publishDeviceKey(
  identity: RequestIdentity,
  input: { publicKey: string; label?: string; platform?: string },
): Promise<DeviceKeyRecord> {
  await ensureE2eeSchema();

  const publicKey = input.publicKey?.trim();
  if (!publicKey) {
    throw new DeviceKeyError("A device public key is required.");
  }

  let decoded: Uint8Array;
  try {
    decoded = decodeBase64Url(publicKey);
  } catch {
    throw new DeviceKeyError("The device public key is not valid base64url.");
  }
  if (decoded.length !== PUBLIC_KEY_BYTES) {
    throw new DeviceKeyError(`The device public key must be ${PUBLIC_KEY_BYTES} bytes.`);
  }

  const platform = normalisePlatform(input.platform);
  const id = deviceKeyId(decoded);

  const { rows } = await getPool().query<DeviceKeyRow>(
    `INSERT INTO user_device_keys (device_key_id, user_id, public_key, label, platform)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id, public_key)
     DO UPDATE SET last_seen_at = now(),
                   revoked_at = NULL,
                   label = COALESCE(NULLIF(EXCLUDED.label, ''), user_device_keys.label)
     RETURNING device_key_id, user_id, public_key, label, platform, created_at::text`,
    [id, identity.userId, publicKey, (input.label ?? "").slice(0, 120), platform],
  );

  return toRecord(rows[0]);
}

/**
 * Public keys of a user, for addressing envelopes to them.
 *
 * Restricted to the caller themselves or to an existing contact. Without that
 * check this would be an open directory of every account on the system.
 */
export async function listDeviceKeys(identity: RequestIdentity, userId: string): Promise<DeviceKeyRecord[]> {
  await ensureE2eeSchema();

  if (userId !== identity.userId && !(await isAllowedContact(identity.userId, userId))) {
    throw new DeviceKeyError("Diese Person ist nicht fuer den Chat freigegeben.");
  }

  return getActiveDeviceKeys(userId);
}

export async function getActiveDeviceKeys(userId: string): Promise<DeviceKeyRecord[]> {
  const { rows } = await getPool().query<DeviceKeyRow>(
    `SELECT device_key_id, user_id, public_key, label, platform, created_at::text
     FROM user_device_keys
     WHERE user_id = $1 AND revoked_at IS NULL
     ORDER BY created_at ASC`,
    [userId],
  );

  return rows.map(toRecord);
}

/**
 * Retire a device. The row is kept so existing envelopes stay readable by any
 * device that still holds the private key, and so history is not cascaded away.
 */
export async function revokeDeviceKey(identity: RequestIdentity, targetDeviceKeyId: string): Promise<void> {
  await ensureE2eeSchema();

  const { rowCount } = await getPool().query(
    `UPDATE user_device_keys
     SET revoked_at = now()
     WHERE device_key_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
    [targetDeviceKeyId, identity.userId],
  );

  if (!rowCount) {
    throw new DeviceKeyError("Dieses Geraet wurde nicht gefunden.");
  }
}

function normalisePlatform(value: string | undefined): DevicePlatform {
  return PLATFORMS.includes(value as DevicePlatform) ? (value as DevicePlatform) : "unknown";
}

function toRecord(row: DeviceKeyRow): DeviceKeyRecord {
  return {
    deviceKeyId: row.device_key_id,
    userId: row.user_id,
    publicKey: row.public_key,
    label: row.label,
    platform: normalisePlatform(row.platform),
    createdAt: row.created_at,
  };
}
