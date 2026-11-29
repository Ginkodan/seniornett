import {
  decodeBase64Url,
  deviceKeyId,
  encodeBase64Url,
  generateDeviceKeyPair,
  messageAad,
  openFromDevice,
  sealToDevice,
  type SealedEnvelope,
} from "@/lib/crypto/e2ee";

/**
 * Turns the crypto primitives into the two operations every client needs:
 * seal a message for everyone who should receive it, and open whatever
 * arrives.
 *
 * Transport-free on purpose. The phone reaches the server over the Bearer API
 * and the tablet over server actions, but the sealing has to be byte-identical
 * on both or they cannot read each other -- so it is written once here and the
 * caller supplies only a way to look up device keys.
 */

/** Everything a device needs to speak for itself, base64url encoded. */
export type DeviceIdentity = {
  userId: string;
  deviceKeyId: string;
  publicKey: string;
  privateKey: string;
};

export type DeviceKey = {
  deviceKeyId: string;
  userId: string;
  publicKey: string;
};

/** Returns the active device keys of one user. */
export type DeviceKeyLookup = (userId: string) => Promise<DeviceKey[]>;

/**
 * What is actually sealed. Versioned JSON rather than a bare string, so
 * attachments, and later read receipts or reactions, ride along without a
 * schema change and without the server learning anything new.
 */
export type MessagePayload = {
  v: 1;
  kind: "text" | "attachment";
  text?: string;
  sentAt: string;
  attachment?: {
    id: string;
    /** base64url content key; never leaves the sealed envelope. */
    key: string;
    mime: string;
    name: string;
    size: number;
  };
};

export type EnvelopeRecord = {
  messageId: string;
  senderId: string;
  recipientId: string;
  senderDeviceKeyId: string | null;
  timestamp: string;
  envelope: SealedEnvelope;
};

export type DecryptedMessage = {
  messageId: string;
  senderId: string;
  text: string;
  timestamp: string;
  own: boolean;
  attachment?: MessagePayload["attachment"];
};

export function createDeviceIdentity(): { publicKey: string; privateKey: string; deviceKeyId: string } {
  const pair = generateDeviceKeyPair();
  return {
    publicKey: encodeBase64Url(pair.publicKey),
    privateKey: encodeBase64Url(pair.privateKey),
    deviceKeyId: deviceKeyId(pair.publicKey),
  };
}

/**
 * Seals one message for every active device of both participants.
 *
 * Both sides, deliberately: without an envelope addressed to the sender's own
 * devices, the sender's other tablet could never show what they wrote.
 */
export async function sealForConversation(args: {
  lookupDeviceKeys: DeviceKeyLookup;
  identity: DeviceIdentity;
  recipientUserId: string;
  payload: MessagePayload;
}): Promise<{ deviceKeyId: string; recipientUserId: string; envelope: SealedEnvelope }[]> {
  const [theirs, mine] = await Promise.all([
    args.lookupDeviceKeys(args.recipientUserId),
    args.lookupDeviceKeys(args.identity.userId),
  ]);

  const plaintext = new TextEncoder().encode(JSON.stringify(args.payload));
  const senderPrivateKey = decodeBase64Url(args.identity.privateKey);
  const senderPublicKey = decodeBase64Url(args.identity.publicKey);

  return [...theirs, ...mine].map((key) => ({
    deviceKeyId: key.deviceKeyId,
    recipientUserId: key.userId,
    envelope: sealToDevice({
      senderPrivateKey,
      senderPublicKey,
      recipientPublicKey: decodeBase64Url(key.publicKey),
      plaintext,
      aad: messageAad({
        senderUserId: args.identity.userId,
        recipientUserId: args.recipientUserId,
        recipientDeviceKeyId: key.deviceKeyId,
        senderDeviceKeyId: args.identity.deviceKeyId,
      }),
    }),
  }));
}

/**
 * Opens an envelope addressed to this device.
 *
 * Returns null rather than throwing when it cannot be read. A message from a
 * device whose key we no longer hold is a normal occurrence after a reinstall,
 * and one unreadable message must not blank the whole conversation.
 */
export function openEnvelope(
  record: EnvelopeRecord,
  identity: DeviceIdentity,
  senderPublicKeys: Map<string, string>,
): DecryptedMessage | null {
  const senderKeyId = record.senderDeviceKeyId;
  const senderPublicKey = senderKeyId ? senderPublicKeys.get(senderKeyId) : undefined;
  if (!senderKeyId || !senderPublicKey) {
    return null;
  }

  try {
    const plaintext = openFromDevice({
      recipientPrivateKey: decodeBase64Url(identity.privateKey),
      recipientPublicKey: decodeBase64Url(identity.publicKey),
      senderPublicKey: decodeBase64Url(senderPublicKey),
      envelope: record.envelope,
      aad: messageAad({
        senderUserId: record.senderId,
        recipientUserId: record.recipientId,
        recipientDeviceKeyId: identity.deviceKeyId,
        senderDeviceKeyId: senderKeyId,
      }),
    });

    const decoded = new TextDecoder().decode(plaintext);

    // Tolerate the pre-payload form: a message that is just a string still
    // renders rather than disappearing.
    let payload: MessagePayload;
    try {
      const parsed: unknown = JSON.parse(decoded);
      payload =
        parsed && typeof parsed === "object" && (parsed as MessagePayload).v === 1
          ? (parsed as MessagePayload)
          : { v: 1, kind: "text", text: decoded, sentAt: record.timestamp };
    } catch {
      payload = { v: 1, kind: "text", text: decoded, sentAt: record.timestamp };
    }

    return {
      messageId: record.messageId,
      senderId: record.senderId,
      text: payload.text ?? "",
      timestamp: record.timestamp,
      own: record.senderId === identity.userId,
      attachment: payload.attachment,
    };
  } catch {
    return null;
  }
}

/** Device-key-id to public-key map for everyone we can currently talk to. */
export async function collectSenderKeys(lookup: DeviceKeyLookup, userIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();

  await Promise.all(
    userIds.map(async (userId) => {
      try {
        for (const key of await lookup(userId)) {
          map.set(key.deviceKeyId, key.publicKey);
        }
      } catch {
        // A contact whose keys cannot be fetched simply shows no messages yet.
      }
    }),
  );

  return map;
}
