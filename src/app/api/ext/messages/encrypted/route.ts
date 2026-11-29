import { ApiError, preflight, readJson, requireString, withIdentity } from "@/lib/api-route";
import { EncryptedMessageError, sendEncryptedMessage, type OutgoingEnvelope } from "@/lib/chat/encrypted-messages";

// POST /api/ext/messages/encrypted
//   { to, senderDeviceKeyId, envelopes[], attachmentIds? }
//
// The server stores ciphertext and enforces addressing only: the recipient
// must be an approved contact, every device named must belong to one of the
// two participants, and every active device of both must be covered.
export const runtime = "nodejs";

export const OPTIONS = preflight;

export async function POST(req: Request): Promise<Response> {
  return withIdentity(req, async (identity, r) => {
    const body = await readJson(r);
    const envelopes = body.envelopes;

    if (!Array.isArray(envelopes) || envelopes.length === 0) {
      throw new ApiError("missing_envelopes", 400);
    }

    try {
      return await sendEncryptedMessage(identity, {
        to: requireString(body, "to"),
        senderDeviceKeyId: requireString(body, "senderDeviceKeyId"),
        envelopes: envelopes as OutgoingEnvelope[],
        attachmentIds: Array.isArray(body.attachmentIds) ? (body.attachmentIds as string[]) : undefined,
      });
    } catch (error) {
      // A stale key list is the one failure the client can act on by itself,
      // so it comes back as 409 carrying the current keys rather than as a
      // flat 400 the client can only show to the user.
      if (error instanceof EncryptedMessageError && error.code === "stale_device_keys") {
        return Response.json({ error: error.code, deviceKeys: error.deviceKeys }, { status: 409 });
      }
      throw error;
    }
  });
}
