import { ApiError, preflight, withIdentity } from "@/lib/api-route";
import { getPairingStatus } from "@/lib/chat/pairing";

// GET /api/ext/pairing/status?token= -> { state, peerUserId, confirm }
//
// Lets the inviter notice that their code was scanned, and by whom, so the
// confirmation MAC can be verified. Restricted to the token's owner.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const OPTIONS = preflight;

export async function GET(req: Request): Promise<Response> {
  return withIdentity(req, async (identity, r) => {
    const token = new URL(r.url).searchParams.get("token")?.trim();
    if (!token) {
      throw new ApiError("missing_token", 400);
    }
    return getPairingStatus(identity, token);
  });
}
