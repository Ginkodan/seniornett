import { preflight, readJson, requireString, withIdentity } from "@/lib/api-route";
import { redeemPairingInvite } from "@/lib/chat/pairing";

// POST /api/ext/pairing/redeem { payload, deviceKeyId, confirm }
// -> { contact, deviceKeys, safetyNumber }
//
// `payload` is the scanned QR text. `confirm` is an HMAC keyed by the raw
// token, which the inviter checks to be sure the key it receives really came
// from whoever scanned the code.
export const runtime = "nodejs";

export const OPTIONS = preflight;

export async function POST(req: Request): Promise<Response> {
  return withIdentity(req, async (identity, r) => {
    const body = await readJson(r);
    return redeemPairingInvite(identity, {
      payload: requireString(body, "payload"),
      deviceKeyId: requireString(body, "deviceKeyId"),
      confirm: requireString(body, "confirm"),
    });
  });
}
