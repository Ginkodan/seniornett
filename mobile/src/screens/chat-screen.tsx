import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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
}: {
  api: ApiClient;
  guard: <T>(action: () => Promise<T>) => Promise<T | null>;
  session: StoredSession;
  contactId: string;
}): React.JSX.Element {
  const [messages, setMessages] = useState<DecryptedMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  const participants = useMemo(() => [contactId, session.userId], [contactId, session.userId]);

  const load = useCallback(async () => {
    try {
      const keys = await collectSenderKeys(api, participants);
      const result = await guard(() => api.envelopes(session.deviceKeyId));
      if (!result) {
        return;
      }

      const opened = result.envelopes
        .map((record) => openEnvelope(record, session, keys))
        .filter((message): message is DecryptedMessage => message !== null)
        .filter((message) => message.senderId === contactId || message.senderId === session.userId)
        .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

      setMessages(opened);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Die Nachrichten konnten nicht geladen werden.");
    }
  }, [api, contactId, guard, participants, session]);

  useEffect(() => {
    void load();
  }, [load]);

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
      const envelopes = await sealForConversation({ api, session, recipientUserId: contactId, text });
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

  return (
    <>
      <div className="sn-mobile-messages">
        {messages.length === 0 && <p className="sn-mobile-note">Noch keine Nachrichten.</p>}

        {messages.map((message) => (
          <div key={message.messageId} className="sn-mobile-bubble" data-own={message.own}>
            {message.text}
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