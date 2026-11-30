import { jsonResponse } from "@/lib/cors";
import { getPool } from "@/lib/db";
import { readVpnIdentity } from "@/lib/request-auth";

/**
 * GET /kiosk-profile -- what this tablet is allowed to show.
 *
 * The tablet is identified by its WireGuard address, so it simply asks for
 * "my profile" and the gateway has already established who that is. There is
 * no device id to spoof and nothing to enrol.
 *
 * Outside /api/ for the same reason as /stream: the internal listener ends
 * every /api/ path in a 404, and sitting on a page path means this is served
 * by the location that already carries the VPN gate and injects the validated
 * identity headers.
 *
 * The pages come from the same inventory entry the gateway's egress allowlist
 * is generated from, so a tile can never point somewhere the firewall will
 * silently drop.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type KioskSite = { id: string; label: string; url: string };

// Not configurable. The kiosk refuses any home page outside the intranet
// anyway, so an override could only ever be the same value or a rejected one.
const HOME_URL = "https://seniornett/";

export async function GET(req: Request): Promise<Response> {
  const identity = readVpnIdentity(req.headers);
  if (!identity) {
    return new Response("unauthorized", { status: 401 });
  }

  const { rows } = await getPool().query<{ sites: KioskSite[] | null }>(
    `SELECT profile -> 'kiosk' -> 'sites' AS sites FROM users WHERE user_id = $1`,
    [identity.userId],
  );

  // A tablet with nothing configured still gets a usable answer: the
  // SeniorNett screens and no extra tiles. Returning an error here would put
  // the device on its cached profile for no reason.
  const sites = Array.isArray(rows[0]?.sites) ? rows[0].sites : [];

  return jsonResponse({ home_url: HOME_URL, sites }, 200, { "Cache-Control": "no-store" });
}
