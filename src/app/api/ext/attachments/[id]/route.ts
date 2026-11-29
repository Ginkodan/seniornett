import { readChatAttachment } from "@/lib/chat/attachments";
import { corsHeaders } from "@/lib/cors";
import { readSessionIdentity } from "@/lib/request-auth";

// GET /api/ext/attachments/<id>?variant=blob|thumb -> the raw ciphertext.
//
// Returns bytes rather than a base64 data URL: the existing media code only
// ever emits data URLs from server actions, which at 15 MB means a 20 MB
// string parsed as JavaScript with no streaming and no caching.
//
// The response is worthless without the content key, which only the
// conversation's participants hold, so it is cached hard and immutably.
export const runtime = "nodejs";

export function OPTIONS(req: Request): Response {
  return new Response(null, { status: 204, headers: corsHeaders(req.headers.get("origin")) });
}

export async function GET(req: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const headers = corsHeaders(req.headers.get("origin"));
  const identity = readSessionIdentity(req.headers);

  if (!identity) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { ...headers, "Content-Type": "application/json" },
    });
  }

  const { id } = await context.params;
  const variant = new URL(req.url).searchParams.get("variant") === "thumb" ? "thumb" : "blob";

  try {
    const { bytes } = await readChatAttachment(identity, { id, variant });

    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        ...headers,
        // Deliberately opaque: the real type is inside the encrypted envelope,
        // and declaring it here would hand the server the metadata back.
        "Content-Type": "application/octet-stream",
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response(JSON.stringify({ error: "Diese Datei wurde nicht gefunden." }), {
      status: 404,
      headers: { ...headers, "Content-Type": "application/json" },
    });
  }
}
