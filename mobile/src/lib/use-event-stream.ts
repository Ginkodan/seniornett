import { useCallback, useEffect, useState } from "react";

import { openEventStream } from "@mobile/lib/sse-client";
import type { StoredSession } from "@mobile/lib/session";

/**
 * The app's single connection to the server's event stream.
 *
 * One connection for the whole app rather than one per screen: the phone's
 * radio is the expensive part, and a second stream would duplicate every
 * event. It is opened here, at the root, because both things that depend on it
 * -- a conversation updating while you are reading it, and the phone ringing
 * when somebody calls -- have to work regardless of which screen is open.
 *
 * Without this the stream existed and was tested but was never connected to,
 * so messages appeared only when a conversation was re-entered and an incoming
 * call never rang at all.
 */
export type IncomingCall = {
  room: string;
  from: string;
  fromName: string;
  url: string;
};

type ChatEvent =
  | { scope: "private"; senderId: string; recipientId: string }
  | { scope: "table" }
  | {
      scope: "call";
      state: "ringing" | "answered" | "ended";
      room: string;
      from: string;
      to: string;
      url: string;
      fromName: string;
    };

export type EventStream = {
  /** Increments whenever a private message arrives, to retrigger a reload. */
  messageTick: number;
  incomingCall: IncomingCall | null;
  dismissCall: () => void;
  connected: boolean;
};

export function useEventStream(session: StoredSession | null, baseUrl: string): EventStream {
  const [messageTick, setMessageTick] = useState(0);
  const [incomingCall, setIncomingCall] = useState<IncomingCall | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!session) {
      return;
    }

    const handle = openEventStream({
      baseUrl,
      token: session.token,
      deviceKeyId: session.deviceKeyId,
      onStateChange: (state) => setConnected(state === "open"),
      onEvent: (event) => {
        if (event.event !== "message") {
          return;
        }

        let parsed: ChatEvent;
        try {
          parsed = JSON.parse(event.data) as ChatEvent;
        } catch {
          return;
        }

        if (parsed.scope === "private") {
          setMessageTick((tick) => tick + 1);
          return;
        }

        if (parsed.scope !== "call") {
          return;
        }

        // Anything other than a ring ends it. Without this the phone kept
        // ringing after the caller hung up, after the call was answered on
        // another device, and after it was declined.
        if (parsed.state !== "ringing") {
          setIncomingCall((current) => (current?.room === parsed.room ? null : current));
          return;
        }

        if (parsed.to === session.userId) {
          // Never replaces a call already ringing -- the person is looking at
          // a name and deciding.
          setIncomingCall((current) =>
            current ?? { room: parsed.room, from: parsed.from, fromName: parsed.fromName, url: parsed.url },
          );
        }
      },
    });

    return () => handle.close();
  }, [session, baseUrl]);

  const dismissCall = useCallback(() => setIncomingCall(null), []);

  return { messageTick, incomingCall, dismissCall, connected };
}
