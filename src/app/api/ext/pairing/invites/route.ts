import { preflight, readJson, requireString, withIdentity } from "@/lib/api-route";
import { createPairingInvite } from "@/lib/chat/pairing";

// POST /api/ext/pairing/invites { deviceKeyId, label?, ttlSeconds?, purpose? }
// -> { token, payload, expiresAt }. `payload` is the string to render as a QR.
//
// The raw token is returned only here, to the inviter. Only its hash is
// stored, so the server cannot later reconstruct it.
export const runtime = "nodejs";

export const OPTIONS = preflight;

export async function POST(req: Request): Promise<Response> {
  return withIdentity(req, async (identity, r) => {
    const body = await readJson(r);
    return createPairingInvite(identity, {
      deviceKeyId: requireString(body, "deviceKeyId"),
      label: typeof body.label === "string" ? body.label : undefined,
      ttlSeconds: typeof body.ttlSeconds === "number" ? body.ttlSeconds : undefined,
      purpose: body.purpose === "enrolment" ? "enrolment" : "contact",
    });
  });
}
