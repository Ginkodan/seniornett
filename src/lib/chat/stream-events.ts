import type { ChatEvent } from "@/lib/chat/event-stream";

/**
 * What the tablet's screens need to know, folded out of the event stream.
 *
 * Pure and transport-free so it can be tested in node without a browser or a
 * server. The counters exist because React effects react to changed values,
 * not to notifications: two messages in a row must trigger two reloads, and a
 * ring that is cleared must be distinguishable from one that was never set.
 */
export type RingingCall = { room: string; from: string; url: string };

export type StreamState = {
  /** Bumped by anything the social hub's bootstrap would render differently. */
  tick: number;
  /** Bumped only by a 1:1 message, so the envelope fetch runs. */
  messageTick: number;
  /** Bumped by every call event, so clearing a ring is applied too. */
  callSeq: number;
  ringing: RingingCall | null;
  /** From the stream's own `ready` frame; no round trip to learn it. */
  selfUserId: string;
};

export const initialStreamState: StreamState = {
  tick: 0,
  messageTick: 0,
  callSeq: 0,
  ringing: null,
  selfUserId: "",
};

export function reduceStreamEvent(state: StreamState, event: ChatEvent): StreamState {
  if (event.scope === "private") {
    // The trigger publishes NEW.body, which is empty for an encrypted message.
    // So this is a signal to go and fetch, never the message itself.
    return { ...state, tick: state.tick + 1, messageTick: state.messageTick + 1 };
  }

  if (event.scope === "table") {
    return { ...state, tick: state.tick + 1 };
  }

  // Calls deliberately do not bump `tick`: nothing on the bootstrap changed,
  // and refetching the whole screen while the tablet is ringing is noise.
  const next = { ...state, callSeq: state.callSeq + 1 };

  if (event.state === "ringing") {
    // Only calls addressed to us ring. An event for a call we placed is our
    // own outgoing one. A second ring never replaces the first -- somebody is
    // looking at a name and deciding.
    return event.to === state.selfUserId && !state.ringing
      ? { ...next, ringing: { room: event.room, from: event.from, url: event.url } }
      : next;
  }

  // Answered elsewhere, declined, or hung up: stop ringing for that room.
  return state.ringing?.room === event.room ? { ...next, ringing: null } : next;
}
