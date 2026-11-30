"use client";

import React from "react";

import type { ChatEvent } from "@/lib/chat/event-stream";
import { initialStreamState, reduceStreamEvent, type StreamState } from "@/lib/chat/stream-events";

/**
 * The tablet's single connection to /stream.
 *
 * One connection for the whole app: a second would duplicate every event, and
 * over HTTP/1.1 each long-lived stream also costs one of the browser's six
 * connections per origin.
 *
 * EventSource is usable here, unlike on the phone, because the tablet is
 * identified by its WireGuard address and needs no Authorization header -- so
 * the browser does the reconnecting, including after the VPN drops. The phone
 * had to hand-roll a parser precisely because it must send a bearer token.
 *
 * `connected` is published so screens can keep their polling as a fallback. A
 * tablet that silently stops receiving messages is far worse than one that
 * asks every three seconds.
 */
export type TabletEventStream = StreamState & {
  connected: boolean;
  /** Bumped on every (re)connect, so consumers refetch what they missed. */
  epoch: number;
};

type Action =
  | { type: "ready"; userId: string }
  | { type: "event"; event: ChatEvent }
  | { type: "disconnected" };

type State = StreamState & { connected: boolean; epoch: number };

const INITIAL: State = { ...initialStreamState, connected: false, epoch: 0 };

function reduce(state: State, action: Action): State {
  if (action.type === "ready") {
    // The server confirming a usable stream. Every consumer treats an epoch
    // change as "catch up now", which is what makes events missed while
    // disconnected structurally impossible to lose.
    return { ...state, selfUserId: action.userId, connected: true, epoch: state.epoch + 1 };
  }
  if (action.type === "disconnected") {
    return state.connected ? { ...state, connected: false } : state;
  }
  return { ...state, ...reduceStreamEvent(state, action.event) };
}

const StreamContext = React.createContext<TabletEventStream>(INITIAL);

/** Backoff ceiling for the case where the browser itself has given up. */
const MAX_RETRY_MS = 60000;

export function EventStreamProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [state, dispatch] = React.useReducer(reduce, INITIAL);
  const [generation, setGeneration] = React.useState(0);
  const attempt = React.useRef(0);
  const retry = React.useRef<number | undefined>(undefined);

  React.useEffect(() => {
    const source = new EventSource("/stream");

    source.addEventListener("ready", (event) => {
      attempt.current = 0;
      try {
        dispatch({ type: "ready", userId: (JSON.parse((event as MessageEvent).data) as { userId: string }).userId });
      } catch {
        // A frame we cannot read is not a reason to drop the connection.
      }
    });

    source.addEventListener("message", (event) => {
      try {
        dispatch({ type: "event", event: JSON.parse((event as MessageEvent).data) as ChatEvent });
      } catch {
        /* ignore an unparseable frame */
      }
    });

    source.addEventListener("error", () => {
      dispatch({ type: "disconnected" });
      // While readyState is CONNECTING the browser is already retrying. CLOSED
      // means it gave up -- a 401, or a 404 from an edge not yet updated -- and
      // a kiosk never reloads, so retry here rather than leaving the tablet on
      // the fallback poller until somebody notices.
      if (source.readyState === EventSource.CLOSED) {
        const delay = Math.min(5000 * 2 ** Math.min(attempt.current, 4), MAX_RETRY_MS);
        attempt.current += 1;
        retry.current = window.setTimeout(() => setGeneration((value) => value + 1), delay);
      }
    });

    return () => {
      window.clearTimeout(retry.current);
      source.close();
    };
  }, [generation]);

  return <StreamContext.Provider value={state}>{children}</StreamContext.Provider>;
}

export function useTabletEventStream(): TabletEventStream {
  return React.useContext(StreamContext);
}
