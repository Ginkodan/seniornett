import { preflight, readJson, requireString, withIdentity } from "@/lib/api-route";
import { endCall } from "@/lib/chat/calls";

// POST /api/ext/calls/end { room } -> { ok: true }
// Declining or hanging up, so the call stops ringing on every device at once
// instead of only on the one that refused it.
export const runtime = "nodejs";

export const OPTIONS = preflight;

export async function POST(req: Request): Promise<Response> {
  return withIdentity(req, async (identity, r) => {
    const body = await readJson(r);
    await endCall(identity, requireString(body, "room"));
    return { ok: true };
  });
}
