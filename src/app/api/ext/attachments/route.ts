import { ApiError, preflight, withIdentity } from "@/lib/api-route";
import { MAX_ATTACHMENT_BYTES, storeChatAttachment } from "@/lib/chat/attachments";

// POST /api/ext/attachments  (multipart: blob, thumb?) -> { id, byteSize, ... }
//
// A route handler rather than a server action on purpose: server actions cap
// request bodies at 1 MB, and a tablet photo is several times that. Note that
// nginx also defaults client_max_body_size to 1 MB, so the proxy in front of
// this needs raising too or uploads fail as an opaque 413.
export const runtime = "nodejs";

export const OPTIONS = preflight;

export async function POST(req: Request): Promise<Response> {
  return withIdentity(req, async (identity, r) => {
    const form = await r.formData().catch(() => null);
    if (!form) {
      throw new ApiError("invalid_body", 400);
    }

    const blob = form.get("blob");
    if (!(blob instanceof File)) {
      throw new ApiError("missing_blob", 400);
    }
    if (blob.size > MAX_ATTACHMENT_BYTES) {
      throw new ApiError("Diese Datei ist zu gross.", 413);
    }

    const thumb = form.get("thumb");

    return storeChatAttachment(identity, {
      blob: new Uint8Array(await blob.arrayBuffer()),
      thumb: thumb instanceof File ? new Uint8Array(await thumb.arrayBuffer()) : undefined,
    });
  });
}
