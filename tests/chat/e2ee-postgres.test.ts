import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { ensureChatRelationship } from "@/lib/chat-core";
import { publishDeviceKey } from "@/lib/chat/device-keys";
import { readChatAttachment, storeChatAttachment } from "@/lib/chat/attachments";
import { ensureE2eeSchema } from "@/lib/chat/e2ee-schema";
import { sendEncryptedMessage, listEnvelopesForDevice } from "@/lib/chat/encrypted-messages";
import { createPairingInvite, redeemPairingInvite } from "@/lib/chat/pairing";
import { decryptAttachment, encryptAttachment, generateContentKey } from "@/lib/crypto/attachment-crypto";
import {
  deviceKeyId,
  encodeBase64Url,
  generateDeviceKeyPair,
  messageAad,
  openFromDevice,
  sealToDevice,
} from "@/lib/crypto/e2ee";
import { pairingConfirmMac } from "@/lib/crypto/pairing-confirm";
import { getPool } from "@/lib/db";

/**
 * End-to-end against a real Postgres. Opt-in, because it needs the
 * docker-compose database:
 *
 *   docker compose up -d postgres
 *   RUN_E2EE_DB_TESTS=true DATABASE_URL=... npx vitest run tests/chat
 *
 * Two tests share one fixture so no path is proved twice: the first covers
 * pairing and message confidentiality, the second covers addressing.
 */
const shouldRun = process.env.RUN_E2EE_DB_TESTS === "true" && Boolean(process.env.DATABASE_URL);
const describeDb = shouldRun ? describe : describe.skip;

const ALICE = "user-parent-001";
const BOB = "user-caregiver-001";

const aliceDevice = generateDeviceKeyPair();
const bobDevice = generateDeviceKeyPair();

const aliceIdentity = { userId: ALICE, language: "de" };
const bobIdentity = { userId: BOB, language: "de" };

/** Unique per run, so the "is it in the database anywhere" search is exact. */
const MARKER = `Apfelkuchen-${Math.floor(Date.now() / 1000)}-geheim`;

let aliceKeyId = "";
let bobKeyId = "";

describeDb("e2ee chat against postgres", () => {
  beforeAll(async () => {
    await ensureE2eeSchema();

    const pool = getPool();
    // Start from a clean slate so a re-run cannot pass on stale rows.
    await pool.query(`DELETE FROM chat_messages WHERE sender_user_id = ANY($1::text[])`, [[ALICE, BOB]]);
    await pool.query(`DELETE FROM chat_relationships WHERE user_id = ANY($1::text[])`, [[ALICE, BOB]]);
    await pool.query(`DELETE FROM user_device_keys WHERE user_id = ANY($1::text[])`, [[ALICE, BOB]]);

    aliceKeyId = (
      await publishDeviceKey(aliceIdentity, {
        publicKey: encodeBase64Url(aliceDevice.publicKey),
        label: "Heidis Tablet",
        platform: "web",
      })
    ).deviceKeyId;

    bobKeyId = (
      await publishDeviceKey(bobIdentity, {
        publicKey: encodeBase64Url(bobDevice.publicKey),
        label: "Ninas Handy",
        platform: "android",
      })
    ).deviceKeyId;
  });

  afterAll(async () => {
    await getPool().end();
  });

  test("scanning a code makes two strangers contacts, once", async () => {
    const invite = await createPairingInvite(aliceIdentity, { deviceKeyId: aliceKeyId, label: "Heidi" });

    const result = await redeemPairingInvite(bobIdentity, {
      payload: invite.payload,
      deviceKeyId: bobKeyId,
      confirm: pairingConfirmMac(invite.token, bobDevice.publicKey),
    });

    expect(result.contact.id).toBe(ALICE);
    expect(result.deviceKeys.map((key) => key.deviceKeyId)).toContain(aliceKeyId);

    const { rows } = await getPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM chat_relationships
       WHERE (user_id = $1 AND contact_user_id = $2) OR (user_id = $2 AND contact_user_id = $1)`,
      [ALICE, BOB],
    );
    expect(rows[0].count).toBe("2");

    // The same code a second time must fail, or photographing the screen
    // would be enough to join a conversation.
    await expect(
      redeemPairingInvite(bobIdentity, {
        payload: invite.payload,
        deviceKeyId: bobKeyId,
        confirm: "x",
      }),
    ).rejects.toMatchObject({ code: "token_used" });
  });

  test("the database never holds the message text", async () => {
    const plaintext = new TextEncoder().encode(MARKER);

    const envelopes = [
      { device: bobDevice, keyId: bobKeyId, userId: BOB },
      { device: aliceDevice, keyId: aliceKeyId, userId: ALICE },
    ].map(({ device, keyId, userId }) => ({
      deviceKeyId: keyId,
      recipientUserId: userId,
      envelope: sealToDevice({
        senderPrivateKey: aliceDevice.privateKey,
        senderPublicKey: aliceDevice.publicKey,
        recipientPublicKey: device.publicKey,
        plaintext,
        aad: messageAad({
          senderUserId: ALICE,
          recipientUserId: BOB,
          recipientDeviceKeyId: keyId,
          senderDeviceKeyId: deviceKeyId(aliceDevice.publicKey),
        }),
      }),
    }));

    const sent = await sendEncryptedMessage(aliceIdentity, {
      to: BOB,
      senderDeviceKeyId: aliceKeyId,
      envelopes,
    });

    const stored = await getPool().query<{ body: string; content_type: string }>(
      `SELECT body, content_type FROM chat_messages WHERE id = $1::bigint`,
      [sent.id],
    );
    expect(stored.rows[0]).toMatchObject({ body: "", content_type: "e2ee" });

    // The real proof: the marker appears nowhere in the stored representation
    // of the message or any of its envelopes.
    const leak = await getPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM chat_messages m
       LEFT JOIN chat_message_envelopes e ON e.message_id = m.id
       WHERE m.id = $1::bigint AND (m::text ILIKE $2 OR e::text ILIKE $2)`,
      [sent.id, `%${MARKER}%`],
    );
    expect(leak.rows[0].count).toBe("0");

    // And the intended recipient still reads it.
    const delivered = await listEnvelopesForDevice(bobIdentity, { deviceKeyId: bobKeyId });
    const mine = delivered.envelopes.find((item) => item.messageId === sent.id);
    expect(mine).toBeDefined();

    const opened = openFromDevice({
      recipientPrivateKey: bobDevice.privateKey,
      recipientPublicKey: bobDevice.publicKey,
      senderPublicKey: aliceDevice.publicKey,
      envelope: mine!.envelope,
      aad: messageAad({
        senderUserId: ALICE,
        recipientUserId: BOB,
        recipientDeviceKeyId: bobKeyId,
        senderDeviceKeyId: aliceKeyId,
      }),
    });
    expect(new TextDecoder().decode(opened)).toBe(MARKER);
  });

  test("a message that would miss one of the peer's devices is refused", async () => {
    // Silent message loss is the failure this prevents: a client with a stale
    // key list would deliver to some devices and not others, invisibly.
    const second = generateDeviceKeyPair();
    await publishDeviceKey(bobIdentity, {
      publicKey: encodeBase64Url(second.publicKey),
      label: "Ninas zweites Geraet",
      platform: "web",
    });

    await expect(
      sendEncryptedMessage(aliceIdentity, {
        to: BOB,
        senderDeviceKeyId: aliceKeyId,
        envelopes: [
          {
            deviceKeyId: bobKeyId,
            recipientUserId: BOB,
            envelope: sealToDevice({
              senderPrivateKey: aliceDevice.privateKey,
              senderPublicKey: aliceDevice.publicKey,
              recipientPublicKey: bobDevice.publicKey,
              plaintext: new TextEncoder().encode("hallo"),
              aad: new Uint8Array(0),
            }),
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "stale_device_keys" });
  });

  test("an attachment is stored as ciphertext and still opens for the recipient", async () => {
    const marker = `Kontoauszug-${MARKER}`;
    const plaintext = new TextEncoder().encode(marker);
    const contentKey = generateContentKey();
    const frame = encryptAttachment(plaintext, contentKey);

    const stored = await storeChatAttachment(aliceIdentity, { blob: frame });
    expect(stored.byteSize).toBe(frame.byteLength);

    // What is at rest in object storage must not contain the plaintext.
    const atRest = await readChatAttachment(aliceIdentity, { id: stored.id, variant: "blob" });
    expect(Buffer.from(atRest.bytes).includes(Buffer.from(marker))).toBe(false);

    // And it still decrypts back to exactly the original bytes.
    expect(decryptAttachment(new Uint8Array(atRest.bytes), contentKey)).toEqual(plaintext);
  });

  test("an outsider cannot fetch an attachment they were never sent", async () => {
    const stored = await storeChatAttachment(aliceIdentity, {
      blob: encryptAttachment(new TextEncoder().encode("privat"), generateContentKey()),
    });

    await expect(
      readChatAttachment({ userId: "user-neighbor-002", language: "de" }, { id: stored.id, variant: "blob" }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  test("an unrelated person's device cannot be added as a recipient", async () => {
    const outsider = generateDeviceKeyPair();
    const outsiderKey = await publishDeviceKey(
      { userId: "user-neighbor-001", language: "de" },
      { publicKey: encodeBase64Url(outsider.publicKey), label: "Ruth", platform: "web" },
    );

    await ensureChatRelationship(ALICE, BOB, null);

    await expect(
      sendEncryptedMessage(aliceIdentity, {
        to: BOB,
        senderDeviceKeyId: aliceKeyId,
        envelopes: [
          {
            deviceKeyId: outsiderKey.deviceKeyId,
            recipientUserId: "user-neighbor-001",
            envelope: sealToDevice({
              senderPrivateKey: aliceDevice.privateKey,
              senderPublicKey: aliceDevice.publicKey,
              recipientPublicKey: outsider.publicKey,
              plaintext: new TextEncoder().encode("hallo"),
              aad: new Uint8Array(0),
            }),
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "unknown_device_key" });
  });
});
