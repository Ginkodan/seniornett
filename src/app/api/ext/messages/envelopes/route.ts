import { ApiError, preflight, withIdentity } from "@/lib/api-route";
import { listEnvelopesForDevice } from "@/lib/chat/encrypted-messages";

// GET /api/ext/messages/envelopes?deviceKeyId=&sinceId=&limit=
//
// Everything addressed to one of the caller's own devices: first load,
// catching up after being offline, and the fallback when a notification was
// too large to carry its ciphertext inline.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const OPTIONS = preflight;

export async function GET(req: Request): Promise<Response> {
  return withIdentity(req, async (identity, r) => {
    const params = new URL(r.url).searchParams;
    const deviceKeyId = params.get("deviceKeyId")?.trim();

    if (!deviceKeyId) {
      throw new ApiError("missing_deviceKeyId", 400);
    }

    const limit = Number(params.get("limit") ?? "");

    return listEnvelopesForDevice(identity, {
      deviceKeyId,
      sinceId: params.get("sinceId")?.trim() || undefined,
      limit: Number.isFinite(limit) && limit > 0 ? limit : undefined,
    });
  });
}
