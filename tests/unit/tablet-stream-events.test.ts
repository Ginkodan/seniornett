import { describe, expect, test } from "vitest";

import type { ChatEvent } from "@/lib/chat/event-stream";
import { initialStreamState, reduceStreamEvent, type StreamState } from "@/lib/chat/stream-events";

/**
 * What the tablet does with each event.
 *
 * Worth testing at this level because the alternative is discovering the rules
 * on a real tablet: a ring that will not clear, or a conversation that reloads
 * itself while somebody is being called.
 */
const ME = "user-tablet";
const THEM = "user-phone";

const base: StreamState = { ...initialStreamState, selfUserId: ME };

function ring(overrides: Partial<Extract<ChatEvent, { scope: "call" }>> = {}): ChatEvent {
  return {
    scope: "call",
    state: "ringing",
    room: "room-1",
    from: THEM,
    to: ME,
    url: "wss://example.test",
    fromName: "Anna",
    ...overrides,
  };
}

describe("tablet stream events", () => {
  test("a private message asks for a reload and an envelope fetch", () => {
    const next = reduceStreamEvent(base, {
      scope: "private",
      id: "1",
      senderId: THEM,
      recipientId: ME,
      text: "",
      timestamp: "now",
    });

    expect(next.tick).toBe(1);
    expect(next.messageTick).toBe(1);
  });

  test("a group message reloads the screen but fetches no envelopes", () => {
    const next = reduceStreamEvent(base, {
      scope: "table",
      id: "1",
      topicId: "t1",
      senderId: THEM,
      text: "hallo",
      timestamp: "now",
    });

    expect(next.tick).toBe(1);
    expect(next.messageTick).toBe(0);
  });

  test("a call addressed to this tablet rings it", () => {
    const next = reduceStreamEvent(base, ring());

    expect(next.ringing).toEqual({ room: "room-1", from: THEM, url: "wss://example.test" });
  });

  test("a call this tablet placed does not ring it", () => {
    // The caller is told about their own call so they learn when it is
    // answered; ringing yourself would be absurd.
    expect(reduceStreamEvent(base, ring({ to: THEM, from: ME })).ringing).toBeNull();
  });

  test("a second call does not replace the one being decided on", () => {
    const ringing = reduceStreamEvent(base, ring());

    const second = reduceStreamEvent(ringing, ring({ room: "room-2", from: "user-third" }));

    expect(second.ringing?.room).toBe("room-1");
  });

  test.each(["answered", "ended"] as const)("%s stops the ringing", (state) => {
    const ringing = reduceStreamEvent(base, ring());

    expect(reduceStreamEvent(ringing, ring({ state })).ringing).toBeNull();
  });

  test("ending a different call leaves this one ringing", () => {
    const ringing = reduceStreamEvent(base, ring());

    expect(reduceStreamEvent(ringing, ring({ state: "ended", room: "room-9" })).ringing?.room).toBe("room-1");
  });

  test("every call event advances the sequence, including one that clears", () => {
    // The screens react to changed values. Without this counter, a ring that
    // is cleared back to null looks identical to never having rung.
    const ringing = reduceStreamEvent(base, ring());
    const cleared = reduceStreamEvent(ringing, ring({ state: "ended" }));

    expect(cleared.callSeq).toBe(2);
    expect(cleared.tick).toBe(0);
  });
});
