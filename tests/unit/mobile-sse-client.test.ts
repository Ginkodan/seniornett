import { describe, expect, test } from "vitest";

import { parseSseStream } from "@mobile/lib/sse-client";

/**
 * The Android client cannot use EventSource, because /api/ext/stream
 * authenticates from the Authorization header and EventSource cannot set one.
 * So the parser is ours, and these are the cases that actually bite: frames
 * split across TCP chunks, and the server's keepalive comments.
 */
const encoder = new TextEncoder();

async function* chunks(...parts: string[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) {
    yield encoder.encode(part);
  }
}

async function collect(source: AsyncIterable<Uint8Array>) {
  const seen = [];
  for await (const event of parseSseStream(source)) {
    seen.push(event);
  }
  return seen;
}

describe("sse parsing", () => {
  test("reads a complete frame", async () => {
    const events = await collect(chunks('event: message\ndata: {"id":"1"}\n\n'));

    expect(events).toEqual([{ event: "message", data: '{"id":"1"}' }]);
  });

  test("reassembles a frame split across chunks", async () => {
    // The realistic failure: a message arriving in two TCP segments would be
    // dropped entirely by a naive split on the chunk boundary.
    const events = await collect(chunks('event: mess', 'age\ndata: {"id":', '"42"}\n\n'));

    expect(events).toEqual([{ event: "message", data: '{"id":"42"}' }]);
  });

  test("ignores the keepalive comments the server sends every 25 seconds", async () => {
    const events = await collect(chunks(": ping\n\n", "event: ready\ndata: ok\n\n", ": ping\n\n"));

    expect(events).toEqual([{ event: "ready", data: "ok" }]);
  });

  test("reads several frames from one chunk", async () => {
    const events = await collect(chunks("event: a\ndata: 1\n\nevent: b\ndata: 2\n\n"));

    expect(events.map((event) => event.event)).toEqual(["a", "b"]);
  });

  test("joins multi-line data as the spec requires", async () => {
    const events = await collect(chunks("data: line one\ndata: line two\n\n"));

    expect(events[0]).toEqual({ event: "message", data: "line one\nline two" });
  });

  test("drops an incomplete trailing frame rather than emitting half a message", async () => {
    const events = await collect(chunks("event: message\ndata: partial"));

    expect(events).toEqual([]);
  });
});
