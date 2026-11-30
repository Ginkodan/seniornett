"use client";

import React from "react";

import {
  listDeviceKeysAction,
  listEnvelopesAction,
  readAttachmentAction,
  sendEncryptedMessageAction,
} from "@/app/actions/chat-e2ee";
import { isInlineImageMime, safeBlobMime } from "@/lib/chat/attachment-policy";
import { decryptAttachment } from "@/lib/crypto/attachment-crypto";
import { decodeBase64Url } from "@/lib/crypto/e2ee";
import {
  collectSenderKeys,
  openEnvelope,
  sealForConversation,
  type DecryptedMessage,
  type DeviceIdentity,
  type MessagePayload,
} from "@/lib/chat/envelope-client";
import type { TabletEventStream } from "@/components/event-stream-provider";
import { tabletIdentity } from "@/lib/chat/tablet-identity";

/**
 * The tablet's end of encrypted 1:1 chat.
 *
 * The server stores an empty body for these messages and keeps the ciphertext
 * in a separate envelope per recipient device, so the conversation the
 * bootstrap returns has no text in it at all. This hook supplies the text, by
 * fetching the envelopes addressed to this tablet and opening them here in the
 * browser.
 *
 * Runs when the stream reports a message rather than on a timer, so the bubble
 * and its text still appear together -- both come from the same event. The
 * timer is kept as a fallback for when the stream is down.
 */
const POLL_MS = 3000;

export type Attachment = NonNullable<MessagePayload["attachment"]>;

export type EncryptedChat = {
  /** Message id to plaintext, for messages this device can read. */
  texts: Map<string, string>;
  /** Message id to the file sent with it, where there was one. */
  attachments: Map<string, Attachment>;
  /** Fetches and decrypts a file, returning an object URL to show it. */
  openAttachment: (attachment: Attachment) => Promise<string>;
  /** True once the device key is known and the first fetch has completed. */
  ready: boolean;
  /** False when this browser holds no device key, so nothing can be read. */
  enrolled: boolean;
  send: (recipientUserId: string, text: string) => Promise<void>;
};

export function useEncryptedChat(currentUserId: string | undefined, stream: TabletEventStream): EncryptedChat {
  // One value rather than two booleans: "not ready and not enrolled" was a
  // state that could never occur, and both flags were always written together.
  const [status, setStatus] = React.useState<"loading" | "unenrolled" | "ready">("loading");
  const [identity, setIdentity] = React.useState<DeviceIdentity | null>(null);
  const [texts, setTexts] = React.useState<Map<string, string>>(() => new Map());
  const [attachments, setAttachments] = React.useState<Map<string, Attachment>>(() => new Map());

  // Mutable across polls: the cursor must not re-request what we already hold,
  // and sender keys are reused rather than refetched for every message.
  const sinceId = React.useRef<string | undefined>(undefined);
  const senderKeys = React.useRef<Map<string, string>>(new Map());

  React.useEffect(() => {
    if (!currentUserId) {
      return;
    }

    let cancelled = false;

    // Deferred rather than read in the effect body: localStorage does not
    // exist while this renders on the server, so it cannot be initial state,
    // and setting state synchronously in an effect cascades renders.
    void Promise.resolve().then(() => {
      if (cancelled) {
        return;
      }
      const identified = tabletIdentity(currentUserId);
      if (identified) {
        setIdentity(identified);
      } else {
        setStatus("unenrolled");
      }
    });

    return () => {
      cancelled = true;
    };
  }, [currentUserId]);

  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const poll = React.useCallback(async (): Promise<void> => {
    if (!identity) {
      return;
    }

      try {
        const { envelopes, nextSinceId } = await listEnvelopesAction({
          deviceKeyId: identity.deviceKeyId,
          sinceId: sinceId.current,
        });

        if (!mounted.current || !envelopes.length) {
          return;
        }

        // A sender we have never seen needs its public key before anything
        // from it can be opened or authenticated.
        const unknown = [
          ...new Set(
            envelopes
              .filter((record) => record.senderDeviceKeyId && !senderKeys.current.has(record.senderDeviceKeyId))
              .map((record) => record.senderId),
          ),
        ];
        if (unknown.length) {
          const fetched = await collectSenderKeys(
            async (userId) => (await listDeviceKeysAction({ userId })).deviceKeys,
            unknown,
          );
          for (const [keyId, publicKey] of fetched) {
            senderKeys.current.set(keyId, publicKey);
          }
        }

        const opened: DecryptedMessage[] = envelopes
          .map((record) => openEnvelope(record, identity, senderKeys.current))
          .filter((message): message is DecryptedMessage => message !== null);

        sinceId.current = nextSinceId ?? sinceId.current;

        if (mounted.current && opened.length) {
          setTexts((previous) => {
            const next = new Map(previous);
            for (const message of opened) {
              next.set(message.messageId, message.text);
            }
            return next;
          });
          setAttachments((previous) => {
            const next = new Map(previous);
            for (const message of opened) {
              if (message.attachment) {
                next.set(message.messageId, message.attachment);
              }
            }
            return next;
          });
        }
      } catch {
        // A failed poll is retried on the next tick. Messages already opened
        // stay on screen rather than flickering out.
      } finally {
        if (mounted.current) {
          setStatus((current) => (current === "loading" ? "ready" : current));
        }
      }
  }, [identity]);

  // First load, every message the stream reports, and once per (re)connect so
  // anything that arrived while it was down is picked up. The cursor makes a
  // repeated fetch cheap: a catch-up that missed nothing returns no rows.
  React.useEffect(() => {
    void poll();
  }, [poll, stream.messageTick, stream.epoch]);

  // Fallback only.
  React.useEffect(() => {
    if (!identity || stream.connected) {
      return;
    }

    const timer = window.setInterval(() => void poll(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [identity, stream.connected, poll]);

  const send = React.useCallback(
    async (recipientUserId: string, text: string): Promise<void> => {
      if (!identity) {
        throw new Error("Dieses Geraet ist noch nicht eingerichtet.");
      }

      const envelopes = await sealForConversation({
        lookupDeviceKeys: async (userId) => (await listDeviceKeysAction({ userId })).deviceKeys,
        identity,
        recipientUserId,
        payload: { v: 1, kind: "text", text, sentAt: new Date().toISOString() },
      });

      await sendEncryptedMessageAction({
        to: recipientUserId,
        senderDeviceKeyId: identity.deviceKeyId,
        envelopes,
      });
    },
    [identity],
  );

  const openAttachment = React.useCallback(async (attachment: Attachment): Promise<string> => {
    if (!isInlineImageMime(attachment.mime)) {
      throw new Error("Diese Art von Datei kann hier nicht angezeigt werden.");
    }

    const { base64 } = await readAttachmentAction({ id: attachment.id });
    const ciphertext = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const plaintext = decryptAttachment(ciphertext, decodeBase64Url(attachment.key));

    // The type comes from the allow-list, not from the sender, so a file whose
    // bytes disagree with its claimed type still cannot run as script here.
    return URL.createObjectURL(new Blob([plaintext as BlobPart], { type: safeBlobMime(attachment.mime) }));
  }, []);

  return { texts, attachments, openAttachment, ready: status !== "loading", enrolled: status !== "unenrolled", send };
}
