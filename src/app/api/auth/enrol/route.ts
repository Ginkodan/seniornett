import { enrolDevice } from "@/lib/chat/enrolment";
import { corsHeaders, jsonResponse } from "@/lib/cors";

// POST /api/auth/enrol { payload, publicKey, displayName?, label?, platform? }
// -> { token, user, deviceKey, invitedBy, safetyNumber }
//
// Unauthenticated by necessity: a new phone has no session yet. What stands in
// for a credential is the single-use enrolment code issued by an already
// authenticated tablet, so an account can only come into existence because
// somebody inside the system deliberately created one.
export const runtime = "nodejs";

export function OPTIONS(req: Request): Response {
  return new Response(null, { status: 204, headers: corsHeaders(req.headers.get("origin")) });
}

export async function POST(req: Request): Promise<Response> {
  const headers = corsHeaders(req.headers.get("origin"));

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: "invalid_body" }, 400, headers);
  }

  const payload = typeof body.payload === "string" ? body.payload.trim() : "";
  const publicKey = typeof body.publicKey === "string" ? body.publicKey.trim() : "";

  if (!payload || !publicKey) {
    return jsonResponse({ error: "missing_payload_or_publicKey" }, 400, headers);
  }

  try {
    const result = await enrolDevice({
      payload,
      publicKey,
      displayName: typeof body.displayName === "string" ? body.displayName : undefined,
      label: typeof body.label === "string" ? body.label : undefined,
      platform: typeof body.platform === "string" ? body.platform : undefined,
    });
    return jsonResponse(result, 200, headers);
  } catch (err) {
    // Enrolment failures are all user-facing and in German; nothing here
    // distinguishes a wrong code from an expired one to the caller beyond the
    // message, which is what the person holding the phone needs to read.
    return jsonResponse({ error: err instanceof Error ? err.message : "enrolment_failed" }, 400, headers);
  }
}
