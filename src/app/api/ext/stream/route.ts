import { preflight } from "@/lib/api-route";
import { chatEventStream } from "@/lib/chat/event-stream";
import { corsHeaders } from "@/lib/cors";
import { readSessionIdentity } from "@/lib/request-auth";

// GET /api/ext/stream (SSE, token-gated) for the phone app.
//
// The delivery rules live in src/lib/chat/event-stream.ts, shared with the
// tablet's /stream. The authentication is deliberately NOT shared: this
// endpoint is on the public internet and may only ever trust a signed session
// token, while /stream is VPN-gated and trusts headers nginx validated. Which
// one applies must be impossible to confuse, so it is one visible line here.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const OPTIONS = preflight;

export async function GET(req: Request): Promise<Response> {
  const cors = corsHeaders(req.headers.get("origin"));

  const identity = readSessionIdentity(req.headers);
  if (!identity) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json", ...cors },
    });
  }

  return chatEventStream(req, identity, cors);
}
