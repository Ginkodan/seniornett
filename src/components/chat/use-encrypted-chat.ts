"use client";

import React from "react";

import {
  currentChatUserIdAction,
  listDeviceKeysAction,
  listEnvelopesAction,
  sendEncryptedMessageAction,
} from "@/app/actions/chat-e2ee";
import {
  collectSenderKeys,
  openEnvelope,
  sealForConversation,
  type DecryptedMessage,
  type DeviceIdentity,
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

export type EncryptedChat = {
  /** Message id to plaintext, for messages this device can read. */
  texts: Map<string, string>;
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

  return { texts, ready, enrolled, send };
}
