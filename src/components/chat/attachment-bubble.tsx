"use client";

import React from "react";

import { type Attachment } from "@/components/chat/use-encrypted-chat";
import { isInlineImageMime } from "@/lib/chat/attachment-policy";

/**
 * A file inside a conversation.
 *
 * Shown only once it has been asked for: the bytes are encrypted and have to
 * be fetched and opened, and doing that for every picture in a long
 * conversation would stall a tablet. One button, the file's name on it, and
 * the picture replaces it in place.
 */
export function AttachmentBubble({
  attachment,
  onOpen,
  t,
}: {
  attachment: Attachment;
  onOpen: (attachment: Attachment) => Promise<string>;
  t: (key: string) => string;
}): React.JSX.Element {
  const [url, setUrl] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Revoked when the bubble goes away, so a long conversation does not hold
  // every picture it has ever shown in memory.
  React.useEffect(() => () => {
    if (url) {
      URL.revokeObjectURL(url);
    }
  }, [url]);

  const open = React.useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      setUrl(await onOpen(attachment));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("socialHub.attachment.failed"));
    } finally {
      setBusy(false);
    }
  }, [attachment, onOpen, t]);

  if (url) {
    return (
      <figure className="messaging-attachment">
        {/* A plain img on purpose: this is a blob: URL of bytes decrypted in
            this browser, and next/image would route it through the server
            optimiser, which both cannot read it and would defeat the point of
            having encrypted it. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt={attachment.name || t("socialHub.attachment.image")}
          // A picture changes the height of the conversation the moment it
          // paints, so it puts itself back in view rather than pushing itself
          // out of it. Aligned to the bottom, because it is the newest thing
          // in the conversation and "nearest" left it half cut off.
          onLoad={(event) => event.currentTarget.scrollIntoView({ block: "end" })}
        />
        <figcaption>{attachment.name}</figcaption>
      </figure>
    );
  }

  return (
    <div className="messaging-attachment">
      <button type="button" className="btn" onClick={() => void open()} disabled={busy || !isInlineImageMime(attachment.mime)}>
        {busy ? t("socialHub.attachment.opening") : attachment.name || t("socialHub.attachment.image")}
      </button>
      {!isInlineImageMime(attachment.mime) ? <p>{t("socialHub.attachment.unsupported")}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
