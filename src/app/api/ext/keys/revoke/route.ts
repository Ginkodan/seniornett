import { preflight, readJson, requireString, withIdentity } from "@/lib/api-route";
import { revokeDeviceKey } from "@/lib/chat/device-keys";

// POST /api/ext/keys/revoke { deviceKeyId } -> retires one of the caller's
// own devices. The row is kept, not deleted: envelopes cascade from it, so
// deleting would destroy history that other devices can still read.
export const runtime = "nodejs";

export const OPTIONS = preflight;

export async function POST(req: Request): Promise<Response> {
  return withIdentity(req, async (identity, r) => {
    const body = await readJson(r);
    await revokeDeviceKey(identity, requireString(body, "deviceKeyId"));
    return { ok: true };
  });
}
