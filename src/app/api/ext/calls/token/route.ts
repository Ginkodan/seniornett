import { preflight, readJson, requireString, withIdentity } from "@/lib/api-route";
import { startCall } from "@/lib/chat/calls";

// POST /api/ext/calls/token { with } -> { token, url, room }
// Mints a LiveKit token for a 1:1 call with an allowed contact, and rings the
// callee. The work lives in src/lib/chat/calls.ts because the tablet does the
// same thing over a server action.
export const runtime = "nodejs";

export const OPTIONS = preflight;

export async function POST(req: Request): Promise<Response> {
  return withIdentity(req, async (identity, r) => {
    const body = await readJson(r);
    return startCall(identity, requireString(body, "with"));
  });
}
