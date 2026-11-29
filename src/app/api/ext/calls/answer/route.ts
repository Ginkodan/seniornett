import { preflight, readJson, requireString, withIdentity } from "@/lib/api-route";
import { answerCall } from "@/lib/chat/calls";

// POST /api/ext/calls/answer { room } -> { token, url, room }
// Answering is not the same as placing a call: minting a fresh token through
// /calls/token re-rang the original caller and swapped the two sides. Only a
// call actually ringing for this person can be answered, so naming a room is
// not enough to be let into it.
export const runtime = "nodejs";

export const OPTIONS = preflight;

export async function POST(req: Request): Promise<Response> {
  return withIdentity(req, async (identity, r) => {
    const body = await readJson(r);
    return answerCall(identity, requireString(body, "room"));
  });
}
