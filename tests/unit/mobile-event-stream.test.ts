import { describe, expect, test, vi } from "vitest";

import { openEventStream } from "@mobile/lib/sse-client";

/**
 * The stream the app actually connects to.
 *
 * parseSseStream is tested separately for framing; what matters here is the
 * connection itself -- that it authenticates by header, names the device, and
 * keeps trying when the radio drops. It was fully implemented and unit-tested
 * at the frame level while no screen ever called it, so messages arrived only
 * when a conversation was reopened and an incoming call never rang.
 */
function streamingResponse(body: string) {
  return {
    ok: true,
    status: 200,
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(body));
        controller.close();
      },
    }),
  };
}

describe("event stream connection", () => {
  test("authenticates by header and names the device", async () => {
    // EventSource cannot set an Authorization header, which is the whole
    // reason this client exists; a regression to it would 401 off-VPN.
    const events: { event: string; data: string }[] = [];
    const fetchImpl = vi.fn().mockResolvedValue(streamingResponse('event: ready\ndata: {"userId":"u1"}\n\n'));

    const handle = openEventStream({
      baseUrl: "https://seniornett.ch",
      token: "tok",
      deviceKeyId: "dev-1",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      onEvent: (event) => events.push(event),
    });

    await vi.waitFor(() => expect(events).toHaveLength(1));
    handle.close();

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://seniornett.ch/api/ext/stream?deviceKeyId=dev-1");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(events[0]).toEqual({ event: "ready", data: '{"userId":"u1"}' });
  });

  test("reconnects after the connection drops", async () => {
    // A phone loses its connection constantly. Giving up on the first failure
    // would leave the app silently deaf until it was restarted.
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new Error("radio gone"))
      .mockResolvedValue(streamingResponse("event: ready\ndata: ok\n\n"));

    const events: { event: string; data: string }[] = [];
    const handle = openEventStream({
      baseUrl: "https://seniornett.ch",
      token: "tok",
      deviceKeyId: "dev-1",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      onEvent: (event) => events.push(event),
    });

    await vi.waitFor(() => expect(events).toHaveLength(1), { timeout: 10000 });
    handle.close();

    expect(fetchImpl.mock.calls.length).toBeGreaterThan(1);
  });

  test("closing stops it reconnecting", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(streamingResponse("event: ready\ndata: ok\n\n"));

    const handle = openEventStream({
      baseUrl: "https://seniornett.ch",
      token: "tok",
      deviceKeyId: "dev-1",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      onEvent: () => undefined,
    });

    handle.close();
    const callsAtClose = fetchImpl.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 1500));

    expect(fetchImpl.mock.calls.length).toBe(callsAtClose);
  });
});
