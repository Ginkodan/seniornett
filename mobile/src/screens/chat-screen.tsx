import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { safeBlobMime } from "@/lib/chat/attachment-policy";
import { decryptAttachment, encryptAttachment, generateContentKey } from "@/lib/crypto/attachment-crypto";
import { decodeBase64Url, encodeBase64Url } from "@/lib/crypto/e2ee";

import type { ApiClient } from "@mobile/lib/api-client";
import { collectSenderKeys, openEnvelope, sealForConversation, type DecryptedMessage } from "@mobile/lib/e2ee-client";
import type { StoredSession } from "@mobile/lib/session";

/**
 * One conversation.
 *
 * Everything shown here was decrypted on this device: the server only ever
 * held ciphertext. Messages that cannot be opened -- typically from a device
 * whose key we no longer have after a reinstall -- are dropped rather than
 * shown as errors, so one unreadable message never blanks the thread.
 */
export function ChatScreen({
  api,
  guard,
  session,
  contactId,
  refreshSignal,
  onCall,
}: {
  api: ApiClient;
  guard: <T>(action: () => Promise<T>) => Promise<T | null>;
  session: StoredSession;
  contactId: string;
  /** Bumped when a message arrives, so an open conversation reloads. */
  refreshSignal?: number;
  onCall: () => void;
}): React.JSX.Element {
  const [messages, setMessages] = useState<DecryptedMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const participants = useMemo(() => [contactId, session.userId], [contactId, session.userId]);

  // Kept across loads so an arriving message costs one small fetch instead of
  // refetching and re-decrypting the whole thread. Without the cursor, every
  // incoming message re-opened all of history -- quadratic over a conversation
  // and all of it X25519 and AEAD work on a phone.
  const openedRef = useRef<Map<string, DecryptedMessage>>(new Map());
  const sinceRef = useRef<string | undefined>(undefined);
  const keysRef = useRef<Map<string, string>>(new Map());
  const knownUsersRef = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const unknown = participants.filter((userId) => !knownUsersRef.current.has(userId));
      if (unknown.length) {
        const fetched = await collectSenderKeys(api, unknown);
        for (const [keyId, publicKey] of fetched) {
          keysRef.current.set(keyId, publicKey);
        }
        for (const userId of unknown) {
          knownUsersRef.current.add(userId);
        }
      }

      const result = await guard(() => api.envelopes(session.deviceKeyId, sinceRef.current));
      if (!result) {
        return;
      }
      sinceRef.current = result.nextSinceId ?? sinceRef.current;

      for (const record of result.envelopes) {
        const message = openEnvelope(record, session, keysRef.current);
        if (message) {
          openedRef.current.set(message.messageId, message);
        }
      }

      setMessages(
        [...openedRef.current.values()]
          .filter((message) => message.senderId === contactId || message.senderId === session.userId)
          .sort((a, b) => a.timestamp.localeCompare(b.timestamp)),
      );
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Die Nachrichten konnten nicht geladen werden.");
    }
  }, [api, contactId, guard, participants, session]);

  useEffect(() => {
    void load();
    // refreshSignal is a dependency on purpose: it changes when the stream
    // reports a new message, which is what makes a conversation update while
    // somebody is reading it rather than only when it is reopened.
  }, [load, refreshSignal]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const send = useCallback(async () => {
    const text = draft.trim();
    if (!text || sending) {
      return;
    }

    setSending(true);
    setStatus(null);

    try {
      const envelopes = await sealForConversation({
        api,
        session,
        recipientUserId: contactId,
        payload: { v: 1, kind: "text", text, sentAt: new Date().toISOString() },
      });
      await guard(() =>
        api.sendEncrypted({ to: contactId, senderDeviceKeyId: session.deviceKeyId, envelopes }),
      );
      setDraft("");
      await load();
    } catch (error) {
      // A stale key list is the one failure worth naming, because the fix is
      // simply to try again once the new device has been fetched.
      const message = error instanceof Error ? error.message : "Die Nachricht konnte nicht gesendet werden.";
      setStatus(message);
    } finally {
      setSending(false);
    }
  }, [api, contactId, draft, guard, load, session, sending]);

  const sendAttachment = useCallback(
    async (file: File) => {
      setSending(true);
      setStatus(null);

      try {
        // Encrypted here, before it ever leaves the phone. The server stores
        // opaque bytes and never learns the name or the type.
        const contentKey = generateContentKey();
        const frame = encryptAttachment(new Uint8Array(await file.arrayBuffer()), contentKey);
        const uploaded = await guard(() => api.uploadAttachment(frame));
        if (!uploaded) {
          return;
        }

        const envelopes = await sealForConversation({
          api,
          session,
          recipientUserId: contactId,
          payload: {
            v: 1,
            kind: "attachment",
            text: file.name,
            sentAt: new Date().toISOString(),
            attachment: {
              id: uploaded.id,
              key: encodeBase64Url(contentKey),
              mime: file.type || "application/octet-stream",
              name: file.name,
              size: file.size,
            },
          },
        });

        await guard(() =>
          api.sendEncrypted({
            to: contactId,
            senderDeviceKeyId: session.deviceKeyId,
            envelopes,
            attachmentIds: [uploaded.id],
          }),
        );
        await load();
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Die Datei konnte nicht gesendet werden.");
      } finally {
        setSending(false);
      }
    },
    [api, contactId, guard, load, session],
  );

  const openAttachment = useCallback(
    async (attachment: NonNullable<DecryptedMessage["attachment"]>) => {
      try {
        const frame = await guard(() => api.downloadAttachment(attachment.id));
        if (!frame) {
          return;
        }
        const bytes = decryptAttachment(frame, decodeBase64Url(attachment.key));

        // Allow-list before any blob URL: an attacker-chosen mime of text/html
        // plus attacker-chosen bytes would otherwise be script execution
        // inside the WebView. Shared with the tablet so the rule has one
        // answer rather than one per client.
        const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: safeBlobMime(attachment.mime) }));
        window.open(url, "_blank");
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Die Datei konnte nicht geöffnet werden.");
      }
    },
    [api, guard],
  );

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept="image/*,application/pdf"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) {
            void sendAttachment(file);
          }
        }}
      />

      <button type="button" className="sn-button sn-button-secondary" onClick={onCall}>
        Videoanruf starten
      </button>

      <div className="sn-mobile-messages">
        {messages.length === 0 && <p className="sn-mobile-note">Noch keine Nachrichten.</p>}

        {messages.map((message) => (
          <div key={message.messageId} className="sn-mobile-bubble" data-own={message.own}>
            {message.attachment ? (
              <button
                type="button"
                className="sn-button sn-button-quiet"
                onClick={() => void openAttachment(message.attachment!)}
              >
                {message.attachment.name || "Datei"} öffnen
              </button>
            ) : (
              message.text
            )}
          </div>
        ))}
        <div ref={endRef} />
      </div>

      {status && (
        <p className="sn-status sn-status-error" role="alert">
          {status}
        </p>
      )}

      <div className="sn-mobile-compose">
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Nachricht schreiben"
          aria-label="Nachricht schreiben"
        />
        <button
          type="button"
          className="sn-button sn-button-secondary"
          onClick={() => fileRef.current?.click()}
          disabled={sending}
        >
          Bild
        </button>
        <button
          type="button"
          className="sn-button sn-button-primary"
          onClick={() => void send()}
          disabled={sending || !draft.trim()}
        >
          Senden
        </button>
      </div>
    </>
  );
}