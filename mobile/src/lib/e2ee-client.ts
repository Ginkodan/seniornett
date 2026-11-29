import {
  collectSenderKeys as collectKeys,
  createDeviceIdentity,
  openEnvelope as open,
  sealForConversation as seal,
  type DecryptedMessage,
  type DeviceIdentity,
  type EnvelopeRecord,
  type MessagePayload,
} from "@/lib/chat/envelope-client";
import type { SealedEnvelope } from "@/lib/crypto/e2ee";

import type { ApiClient } from "@mobile/lib/api-client";
import type { StoredSession } from "@mobile/lib/session";

/**
 * The phone's transport binding for the shared envelope client.
 *
 * Sealing and opening live in src/lib/chat/envelope-client.ts because the
 * tablet performs the identical operations over server actions; only the way
 * device keys are fetched differs, and that is all this file supplies.
 */
export type { DecryptedMessage, MessagePayload };
export { createDeviceIdentity };

const lookupVia = (api: ApiClient) => async (userId: string) => (await api.listDeviceKeys(userId)).deviceKeys;

const identityOf = (session: StoredSession): DeviceIdentity => ({
  userId: session.userId,
  deviceKeyId: session.deviceKeyId,
  publicKey: session.publicKey,
  privateKey: session.privateKey,
});

export async function sealForConversation(args: {
  api: ApiClient;
  session: StoredSession;
  recipientUserId: string;
  payload: MessagePayload;
}): Promise<{ deviceKeyId: string; recipientUserId: string; envelope: SealedEnvelope }[]> {
  return seal({
    lookupDeviceKeys: lookupVia(args.api),
    identity: identityOf(args.session),
    recipientUserId: args.recipientUserId,
    payload: args.payload,
  });
}

export function openEnvelope(
  record: EnvelopeRecord,
  session: StoredSession,
  senderPublicKeys: Map<string, string>,
): DecryptedMessage | null {
  return open(record, identityOf(session), senderPublicKeys);
}

export async function collectSenderKeys(api: ApiClient, userIds: string[]): Promise<Map<string, string>> {
  return collectKeys(lookupVia(api), userIds);
}
