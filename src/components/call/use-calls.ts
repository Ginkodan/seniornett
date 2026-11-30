"use client";

import React from "react";

import { answerCallAction, endCallAction, ringingCallAction, startCallAction } from "@/app/actions/chat-e2ee";
import type { TabletEventStream } from "@/components/event-stream-provider";
import type { CallGrant, RingingCall } from "@/lib/chat/calls";

/**
 * Calling, from the tablet's side.
 *
 * Rings arrive on the event stream, so the tablet is told rather than asking.
 * The asking is kept as a fallback for when the stream is down: a call that
 * never rings is a worse failure than one that takes three seconds.
 */
const RING_POLL_MS = 3000;

export type Calls = {
  ringing: RingingCall | null;
  grant: CallGrant | null;
  busy: boolean;
  error: string | null;
  start: (contactUserId: string) => Promise<void>;
  accept: () => Promise<void>;
  decline: () => Promise<void>;
  leave: () => Promise<void>;
};

export function useCalls(stream: TabletEventStream): Calls {
  // Only what cannot be derived is stored: what the fallback poll found, and
  // which call this person has already answered or declined.
  const [polledRinging, setPolledRinging] = React.useState<RingingCall | null>(null);
  const [dismissedRoom, setDismissedRoom] = React.useState<string | null>(null);
  const [grant, setGrant] = React.useState<CallGrant | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // While in a call there is nothing to ring about, and polling would only
  // offer the person a call they are already on.
  const inCall = grant !== null;

  // What the stream says is authoritative once it has said anything; before
  // that, and whenever it is down, the fallback poll is all there is.
  // Derived rather than mirrored into state, so an answered/ended event that
  // clears the ring needs no effect to apply it.
  const candidate = stream.connected && stream.callSeq > 0 ? stream.ringing : polledRinging;
  const ringing = candidate && candidate.room !== dismissedRoom ? candidate : null;

  // Once per connection: a call that started while the stream was down was
  // announced to nobody, and only the stored invite still knows about it.
  React.useEffect(() => {
    if (!stream.connected || inCall) {
      return;
    }

    let cancelled = false;
    void ringingCallAction()
      .then(({ call }) => {
        if (!cancelled && call) {
          setPolledRinging((current) => current ?? call);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [stream.epoch, stream.connected, inCall]);

  // The other side hung up or the call was answered elsewhere: leave the call
  // screen instead of sitting in a room nobody else is in.
  React.useEffect(() => {
    if (grant && stream.callSeq > 0 && !stream.ringing) {
      // A hang-up by the other side is an external event; there is nothing on
      // this device to derive it from, so reacting to it is the point.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setGrant((current) => (current?.room === grant.room ? null : current));
    }
    // Only a call transition should close the screen, never a re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream.callSeq]);

  // Fallback only, for when there is no stream to be told by.
  React.useEffect(() => {
    if (inCall || stream.connected) {
      return;
    }

    let cancelled = false;

    const poll = async (): Promise<void> => {
      try {
        const { call } = await ringingCallAction();
        if (!cancelled) {
          setPolledRinging(call);
        }
      } catch {
        // Retried on the next tick; a failed poll must not clear a call that
        // is already ringing on screen.
      }
    };

    void poll();
    const timer = window.setInterval(() => void poll(), RING_POLL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [inCall, stream.connected]);

  /**
   * One call action at a time.
   *
   * `busy` alone could not do this: it only keeps a second tap out once a
   * render has landed in between, and two taps from one hand arrive closer
   * together than that. Starting twice sent two ring events and replaced the
   * grant, which tears the LiveKit room down and rejoins it -- so the double
   * tap that means "I am not sure it heard me" was the one thing that stopped
   * the call connecting.
   *
   * Guarding here rather than at each button covers start, accept and decline
   * together, and keeps the next action added here guarded by default.
   */
  const running = React.useRef(false);

  const run = React.useCallback(async (action: () => Promise<void>) => {
    if (running.current) {
      return;
    }
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Der Anruf hat nicht geklappt.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);

  const start = React.useCallback(
    async (contactUserId: string) => {
      await run(async () => {
        setGrant(await startCallAction({ with: contactUserId }));
      });
    },
    [run],
  );

  const accept = React.useCallback(async () => {
    const call = ringing;
    if (!call) {
      return;
    }
    await run(async () => {
      setGrant(await answerCallAction({ room: call.room }));
      setDismissedRoom(call.room);
    });
  }, [ringing, run]);

  const decline = React.useCallback(async () => {
    const call = ringing;
    if (!call) {
      return;
    }
    await run(async () => {
      await endCallAction({ room: call.room });
      setDismissedRoom(call.room);
    });
  }, [ringing, run]);

  const leave = React.useCallback(async () => {
    const room = grant?.room;
    setGrant(null);
    if (room) {
      // Ends it for the other side too, so a hung-up call stops ringing
      // instead of being answered into an empty room.
      await endCallAction({ room }).catch(() => undefined);
    }
  }, [grant]);

  return { ringing, grant, busy, error, start, accept, decline, leave };
}
