import { chatEventStream } from "@/lib/chat/event-stream";
import { readVpnIdentity } from "@/lib/request-auth";

/**
 * GET /stream -- the tablet's event stream, identified by its WireGuard address.
 *
 * Deliberately not under /api/. The internal listener ends every /api/ path in
 * a 404 so the Bearer-only public API is not a second surface on the VPN, and
 * the tablet's stream has to live outside that rule. Sitting on a page path
 * also means it is served by the location nginx already generates for "/" --
 * which is where the allow/deny, the auth_request and the overwrite of every
 * X-User-* header are. There is no second copy of the gate to get wrong.
 *
 * On seniornett.ch this path is answered by the brand site, not by this
 * process: the only public route to the app matches /api/auth/ and /api/ext/.
 * check.yml asserts both halves of that.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const identity = readVpnIdentity(req.headers);
  if (!identity) {
    // No CORS headers: the only caller is the tablet's own page, same origin.
    return new Response("unauthorized", { status: 401 });
  }

  return chatEventStream(req, identity, {});
}
