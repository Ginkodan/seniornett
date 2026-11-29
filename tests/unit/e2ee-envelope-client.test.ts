import { describe, expect, test } from "vitest";

import {
  collectSenderKeys,
  createDeviceIdentity,
  openEnvelope,
  sealForConversation,
  type DeviceIdentity,
  type DeviceKey,
  type EnvelopeRecord,
} from "@/lib/chat/envelope-client";

/**
 * The layer between the crypto primitives and the screens.
 *
 * Worth its own tests because the primitives were correct while this was
 * missing on the tablet entirely: messages arrived, were stored as ciphertext,
 * and rendered as empty bubbles. Nothing below this level could have caught
 * that, and nothing above it could have explained it.
 */
const TABLET = "user-tablet";
const PHONE = "user-phone";

function identity(userId: string): DeviceIdentity {
  const created = createDeviceIdentity();
  return { userId, ...created };
}

/** A directory of the devices each user reads on. */
function directory(...people: { userId: string; devices: DeviceIdentity[] }[]) {
  const keys = new Map<string, DeviceKey[]>(
    people.map((person) => [
      person.userId,
      person.devices.map((device) => ({
        deviceKeyId: device.deviceKeyId,
        userId: person.userId,
        publicKey: device.publicKey,
      })),
    ]),
  );

  return {
    lookup: async (userId: string): Promise<DeviceKey[]> => keys.get(userId) ?? [],
    senderKeys: new Map(
      people.flatMap((person) => person.devices.map((device) => [device.deviceKeyId, device.publicKey] as const)),
    ),
  };
}

function recordFor(
  sealed: Awaited<ReturnType<typeof sealForConversation>>,
  recipient: DeviceIdentity,
  sender: DeviceIdentity,
  recipientUserId: string,
): EnvelopeRecord {
  const addressed = sealed.find((entry) => entry.deviceKeyId === recipient.deviceKeyId);
  if (!addressed) {
    throw new Error("nothing was addressed to that device");
  }
  return {
    messageId: "1",
    senderId: sender.userId,
    recipientId: recipientUserId,
    senderDeviceKeyId: sender.deviceKeyId,
    timestamp: "2026-11-29T22:00:00Z",
    envelope: addressed.envelope,
  };
}

describe("envelope client", () => {
  test("a message sealed on the phone opens on the tablet", async () => {
    // The two clients reach the server by different transports and seal with
    // the same code. If that ever diverges they stop being able to read each
    // other, which is precisely how this surfaced.
    const phone = identity(PHONE);
    const tablet = identity(TABLET);
    const { lookup, senderKeys } = directory({ userId: PHONE, devices: [phone] }, { userId: TABLET, devices: [tablet] });

    const sealed = await sealForConversation({
      lookupDeviceKeys: lookup,
      identity: phone,
      recipientUserId: TABLET,
      payload: { v: 1, kind: "text", text: "Guten Morgen", sentAt: "2026-11-29T22:00:00Z" },
    });

    const opened = openEnvelope(recordFor(sealed, tablet, phone, TABLET), tablet, senderKeys);

    expect(opened?.text).toBe("Guten Morgen");
    expect(opened?.own).toBe(false);
  });

  test("the sender's own second device can read what they sent", async () => {
    // Without an envelope addressed back to the sender, somebody writing from
    // their phone would find their own message blank on their tablet.
    const phone = identity(PHONE);
    const ownTablet = identity(PHONE);
    const theirs = identity(TABLET);
    const { lookup, senderKeys } = directory(
      { userId: PHONE, devices: [phone, ownTablet] },
      { userId: TABLET, devices: [theirs] },
    );

    const sealed = await sealForConversation({
      lookupDeviceKeys: lookup,
      identity: phone,
      recipientUserId: TABLET,
      payload: { v: 1, kind: "text", text: "Bis bald", sentAt: "2026-11-29T22:00:00Z" },
    });

    const opened = openEnvelope(recordFor(sealed, ownTablet, phone, TABLET), ownTablet, senderKeys);

    expect(opened?.text).toBe("Bis bald");
    expect(opened?.own).toBe(true);
  });

  test("every device of both people is addressed", async () => {
    const phone = identity(PHONE);
    const theirTablet = identity(TABLET);
    const theirPhone = identity(TABLET);
    const { lookup } = directory(
      { userId: PHONE, devices: [phone] },
      { userId: TABLET, devices: [theirTablet, theirPhone] },
    );

    const sealed = await sealForConversation({
      lookupDeviceKeys: lookup,
      identity: phone,
      recipientUserId: TABLET,
      payload: { v: 1, kind: "text", text: "Hallo", sentAt: "2026-11-29T22:00:00Z" },
    });

    expect(new Set(sealed.map((entry) => entry.deviceKeyId))).toEqual(
      new Set([phone.deviceKeyId, theirTablet.deviceKeyId, theirPhone.deviceKeyId]),
    );
  });

  test("an envelope this device cannot open yields null rather than throwing", async () => {
    // One unreadable message -- a contact who reinstalled, say -- must not take
    // the surrounding conversation down with it.
    const phone = identity(PHONE);
    const tablet = identity(TABLET);
    const stranger = identity(TABLET);
    const { lookup, senderKeys } = directory({ userId: PHONE, devices: [phone] }, { userId: TABLET, devices: [tablet] });

    const sealed = await sealForConversation({
      lookupDeviceKeys: lookup,
      identity: phone,
      recipientUserId: TABLET,
      payload: { v: 1, kind: "text", text: "geheim", sentAt: "2026-11-29T22:00:00Z" },
    });

    expect(openEnvelope(recordFor(sealed, tablet, phone, TABLET), stranger, senderKeys)).toBeNull();
  });

  test("a sender whose key is unknown is not guessed at", async () => {
    const phone = identity(PHONE);
    const tablet = identity(TABLET);
    const { lookup } = directory({ userId: PHONE, devices: [phone] }, { userId: TABLET, devices: [tablet] });

    const sealed = await sealForConversation({
      lookupDeviceKeys: lookup,
      identity: phone,
      recipientUserId: TABLET,
      payload: { v: 1, kind: "text", text: "x", sentAt: "2026-11-29T22:00:00Z" },
    });

    expect(openEnvelope(recordFor(sealed, tablet, phone, TABLET), tablet, new Map())).toBeNull();
  });

  test("a contact whose keys cannot be fetched does not fail the whole lookup", async () => {
    const phone = identity(PHONE);
    const { lookup } = directory({ userId: PHONE, devices: [phone] });

    const keys = await collectSenderKeys(async (userId) => {
      if (userId === "broken") {
        throw new Error("unreachable");
      }
      return lookup(userId);
    }, [PHONE, "broken"]);

    expect(keys.get(phone.deviceKeyId)).toBe(phone.publicKey);
  });
});
