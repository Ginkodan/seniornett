import { ApiError, preflight, readJson, requireString, withIdentity } from "@/lib/api-route";
import { listDeviceKeys, publishDeviceKey } from "@/lib/chat/device-keys";

// GET  /api/ext/keys?userId=  -> that user's active device public keys.
// POST /api/ext/keys { publicKey, label?, platform? } -> registers this device.
//
// The GET is restricted to the caller or an existing contact; without that it
// would be an open directory of every account on the system.
export const runtime = "nodejs";

export const OPTIONS = preflight;

export async function GET(req: Request): Promise<Response> {
  return withIdentity(req, async (identity, r) => {
    const userId = new URL(r.url).searchParams.get("userId")?.trim();
    if (!userId) {
      throw new ApiError("missing_userId", 400);
    }
    return { userId, deviceKeys: await listDeviceKeys(identity, userId) };
  });
}

export async function POST(req: Request): Promise<Response> {
  return withIdentity(req, async (identity, r) => {
    const body = await readJson(r);
    return publishDeviceKey(identity, {
      publicKey: requireString(body, "publicKey"),
      label: typeof body.label === "string" ? body.label : undefined,
      platform: typeof body.platform === "string" ? body.platform : undefined,
    });
  });
}
