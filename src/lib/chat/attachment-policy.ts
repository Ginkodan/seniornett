/**
 * Which attachment types may be handed to a browser.
 *
 * One list, because this is a security rule and it was being decided
 * separately on each client -- with different answers. Both the bytes and the
 * claimed type come from the other end of a conversation, so "image/svg+xml"
 * or "text/html" with matching bytes is script execution on our own origin.
 *
 * Anything not on the list is served as application/octet-stream, which a
 * browser will download rather than render.
 */
const RENDERABLE = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
  "audio/mpeg",
  "audio/mp4",
  "video/mp4",
]);

/** True when the type can be shown in place rather than only downloaded. */
export function isRenderableMime(mime: string): boolean {
  return RENDERABLE.has(mime);
}

/** True when the type is an image, so it can be shown inline in a bubble. */
export function isInlineImageMime(mime: string): boolean {
  return RENDERABLE.has(mime) && mime.startsWith("image/");
}

/** The type that is safe to put on a Blob for this attachment. */
export function safeBlobMime(mime: string): string {
  return RENDERABLE.has(mime) ? mime : "application/octet-stream";
}
