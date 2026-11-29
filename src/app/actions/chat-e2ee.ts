"use server";

import { headers } from "next/headers";

import { readChatAttachment } from "@/lib/chat/attachments";
import { answerCall, endCall, ringingCallFor, startCall } from "@/lib/chat/calls";
import { listDeviceKeys, publishDeviceKey } from "@/lib/chat/device-keys";
import { listEnvelopesForDevice, sendEncryptedMessage, type OutgoingEnvelope } from "@/lib/chat/encrypted-messages";
import { createPairingInvite, getPairingStatus, type PairingPurpose } from "@/lib/chat/pairing";
import { requireIdentityHeaders } from "@/lib/request-auth";

/**
 * The tablet's half of encrypted chat.
 *
 * On-VPN tablets authenticate by nginx-injected identity headers rather than a
 * bearer token, so they cannot use /api/ext/*. These actions are the second
 * transport onto the same functions the phone calls over that API: one
 * authorisation implementation, two ways in. Nothing here can see plaintext --
 * the sealing and opening happen in the browser.
 */

export async function publishTabletDeviceKeyAction(input: { publicKey: string; label?: string }) {
  const identity = requireIdentityHeaders(await headers());
  return publishDeviceKey(identity, { publicKey: input.publicKey, label: input.label ?? "Tablet", platform: "web" });
}

export async function createPairingInviteAction(input: { deviceKeyId: string; purpose?: PairingPurpose; label?: string }) {
  const identity = requireIdentityHeaders(await headers());
  return createPairingInvite(identity, {
    deviceKeyId: input.deviceKeyId,
    purpose: input.purpose ?? "contact",
    label: input.label,
  });
}

export async function getPairingStatusAction(input: { token: string }) {
  const identity = requireIdentityHeaders(await headers());
  return getPairingStatus(identity, input.token);
}

/**
 * A contact's active device keys, so the browser can address an envelope to
 * every device they read on. Authorisation is enforced inside listDeviceKeys,
 * which refuses anyone who is not an approved contact -- without that this
 * would be a user directory.
 */
export async function listDeviceKeysAction(input: { userId: string }) {
  const identity = requireIdentityHeaders(await headers());
  return { deviceKeys: await listDeviceKeys(identity, input.userId) };
}

export async function sendEncryptedMessageAction(input: {
  to: string;
  senderDeviceKeyId: string;
  envelopes: OutgoingEnvelope[];
  attachmentIds?: string[];
}) {
  const identity = requireIdentityHeaders(await headers());
  return sendEncryptedMessage(identity, input);
}

export async function listEnvelopesAction(input: { deviceKeyId: string; sinceId?: string; limit?: number }) {
  const identity = requireIdentityHeaders(await headers());
  return listEnvelopesForDevice(identity, input);
}

/**
 * Who the browser is, according to the identity headers nginx injected.
 *
 * The browser needs its own user id to build the AAD that binds a message to
 * its sender and recipient. Taken from the request rather than from
 * /api/identity so that chat does not depend on a separate service being up.
 */
export async function currentChatUserIdAction(): Promise<{ userId: string }> {
  const identity = requireIdentityHeaders(await headers());
  return { userId: identity.userId };
}

/**
 * The tablet's half of calling.
 *
 * The intranet blocks /api/, so the tablet cannot use the bearer routes or
 * hold an event stream. It asks for a ringing call on the same three-second
 * cadence the rest of the screen already polls on.
 */
export async function startCallAction(input: { with: string }) {
  const identity = requireIdentityHeaders(await headers());
  return startCall(identity, input.with);
}

export async function ringingCallAction() {
  const identity = requireIdentityHeaders(await headers());
  return { call: await ringingCallFor(identity) };
}

export async function answerCallAction(input: { room: string }) {
  const identity = requireIdentityHeaders(await headers());
  return answerCall(identity, input.room);
}

export async function endCallAction(input: { room: string }) {
  const identity = requireIdentityHeaders(await headers());
  await endCall(identity, input.room);
}

/**
 * An attachment's ciphertext, for the tablet to decrypt in the browser.
 *
 * Base64 because a server action cannot stream bytes. The content key is not
 * here and never passes through the server: it travels inside the sealed
 * message, so this is unreadable to anyone who only has what the server holds.
 */
export async function readAttachmentAction(input: { id: string; variant?: "blob" | "thumb" }) {
  const identity = requireIdentityHeaders(await headers());
  const { bytes } = await readChatAttachment(identity, { id: input.id, variant: input.variant ?? "blob" });
  return { base64: bytes.toString("base64") };
}
