"use client";

import React from "react";

import { answerCallAction, endCallAction, ringingCallAction, startCallAction } from "@/app/actions/chat-e2ee";
import type { CallGrant } from "@/lib/chat/calls";

/**
 * Calling, from the tablet's side.
 *
 * Asks whether anything is ringing rather than being told: the intranet blocks
 * /api/, so the tablet has no event stream. Three seconds matches the cadence
 * the screen already polls on, and is quick enough that a caller does not give
 * up before the tablet rings.
 */
const RING_POLL_MS = 3000;

export type Ringing = { room: string; from: string; url: string };

export type Calls = {
  ringing: Ringing | null;
  grant: CallGrant | null;
  busy: boolean;
  error: string | null;
  start: (contactUserId: string) => Promise<void>;
  accept: () => Promise<void>;
  decline: () => Promise<void>;
  leave: () => Promise<void>;
};

export function useCalls(enabled: boolean): Calls {
  const [ringing, setRinging] = React.useState<Ringing | null>(null);
  const [grant, setGrant] = React.useState<CallGrant | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // While in a call there is nothing to ring about, and polling would only
  // offer the person a call they are already on.
  const inCall = grant !== null;

  React.useEffect(() => {
    if (!enabled || inCall) {
      return;
    }

    let cancelled = false;

    const poll = async (): Promise<void> => {
      try {
        const { call } = await ringingCallAction();
        if (!cancelled) {
          setRinging(call);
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
  }, [enabled, inCall]);

  const run = React.useCallback(async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Der Anruf hat nicht geklappt.");
    } finally {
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
      setRinging(null);
    });
  }, [ringing, run]);

  const decline = React.useCallback(async () => {
    const call = ringing;
    if (!call) {
      return;
    }
    await run(async () => {
      await endCallAction({ room: call.room });
      setRinging(null);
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
