"use client";

import React from "react";

import {
  currentChatUserIdAction,
  listDeviceKeysAction,
  listEnvelopesAction,
  readAttachmentAction,
  sendEncryptedMessageAction,
} from "@/app/actions/chat-e2ee";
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
import { readTabletDeviceKey } from "@/lib/chat/tablet-identity";

/**
 * The tablet's end of encrypted 1:1 chat.
 *
 * The server stores an empty body for these messages and keeps the ciphertext
 * in a separate envelope per recipient device, so the conversation the
 * bootstrap returns has no text in it at all. This hook supplies the text, by
 * fetching the envelopes addressed to this tablet and opening them here in the
 * browser.
 *
 * Polled on the same three-second cadence as the rest of the screen rather
 * than on its own timer, so an arriving message and its text appear together
 * instead of the bubble showing up first and filling in afterwards.
 */
const POLL_MS = 3000;

export type Attachment = NonNullable<MessagePayload["attachment"]>;

/**
 * Types that are safe to hand a browser as a blob URL.
 *
 * An allow-list rather than whatever the sender claimed: the mime and the
 * bytes both come from the other end, and "image/svg+xml" or text/html would
 * be script execution on this origin.
 */
const VIEWABLE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"]);

export function isViewable(attachment: Attachment): boolean {
  return VIEWABLE_TYPES.has(attachment.mime);
}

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

export function useEncryptedChat(): EncryptedChat {
  const [identity, setIdentity] = React.useState<DeviceIdentity | null>(null);
  const [enrolled, setEnrolled] = React.useState(true);
  const [ready, setReady] = React.useState(false);
  const [texts, setTexts] = React.useState<Map<string, string>>(() => new Map());
  const [attachments, setAttachments] = React.useState<Map<string, Attachment>>(() => new Map());

  // Mutable across polls: the cursor must not re-request what we already hold,
  // and sender keys are reused rather than refetched for every message.
  const sinceId = React.useRef<string | undefined>(undefined);
  const senderKeys = React.useRef<Map<string, string>>(new Map());

  React.useEffect(() => {
    let cancelled = false;

    // The device key is read here rather than as initial state because
    // localStorage does not exist while this renders on the server, and a
    // guess at render time would differ from what the browser then finds.
    const resolve = async (): Promise<void> => {
      const stored = readTabletDeviceKey();

      try {
        if (!stored) {
          throw new Error("no device key on this tablet");
        }
        const { userId } = await currentChatUserIdAction();
        if (!cancelled) {
          setIdentity({ userId, ...stored });
        }
      } catch {
        // Without a key or an identity nothing can be opened; the conversation
        // then says so rather than showing empty bubbles.
        if (!cancelled) {
          setEnrolled(false);
          setReady(true);
        }
      }
    };

    void resolve();

    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    if (!identity) {
      return;
    }

    let cancelled = false;

    const poll = async (): Promise<void> => {
      try {
        const { envelopes, nextSinceId } = await listEnvelopesAction({
          deviceKeyId: identity.deviceKeyId,
          sinceId: sinceId.current,
        });

        if (cancelled || !envelopes.length) {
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

        if (!cancelled && opened.length) {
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
        if (!cancelled) {
          setReady(true);
        }
      }
    };

    void poll();
    const timer = window.setInterval(() => void poll(), POLL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [identity]);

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
    if (!isViewable(attachment)) {
      throw new Error("Diese Art von Datei kann hier nicht angezeigt werden.");
    }

    const { base64 } = await readAttachmentAction({ id: attachment.id });
    const ciphertext = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const plaintext = decryptAttachment(ciphertext, decodeBase64Url(attachment.key));

    // The type comes from the allow-list, not from the sender, so a file whose
    // bytes disagree with its claimed type still cannot run as script here.
    return URL.createObjectURL(new Blob([plaintext as BlobPart], { type: attachment.mime }));
  }, []);

  return { texts, attachments, openAttachment, ready, enrolled, send };
}
