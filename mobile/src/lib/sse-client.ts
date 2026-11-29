/**
 * Server-Sent Events over fetch.
 *
 * EventSource cannot be used: /api/ext/stream authenticates from the
 * Authorization header only, and EventSource provides no way to set headers.
 * Widening the server to accept a token in the query string would put a
 * credential into URLs and logs, so the client parses the stream itself.
 *
 * Written as a pure parser over an async line source, so it is exercised in
 * Node with a synthetic stream rather than needing a browser.
 */

export type SseEvent = {
  event: string;
  data: string;
};

/** Splits a byte stream into SSE events, tolerating frames split across chunks. */
export async function* parseSseStream(
  chunks: AsyncIterable<Uint8Array>,
  decoder: TextDecoder = new TextDecoder(),
): AsyncGenerator<SseEvent> {
  let buffer = "";

  for await (const chunk of chunks) {
    buffer += decoder.decode(chunk, { stream: true });

    let separator = buffer.indexOf("\n\n");
    while (separator !== -1) {
      const frame = buffer.slice(0, separator);
      buffer = buffer.slice(separator + 2);

      const parsed = parseFrame(frame);
      if (parsed) {
        yield parsed;
      }

      separator = buffer.indexOf("\n\n");
    }
  }
}

function parseFrame(frame: string): SseEvent | null {
  let event = "message";
  const data: string[] = [];

  for (const line of frame.split("\n")) {
    // Comment lines carry the server's 25-second keepalive; ignore them.
    if (!line || line.startsWith(":")) {
      continue;
    }
    if (line.startsWith("event:")) {
      event = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      data.push(line.slice(5).replace(/^ /, ""));
    }
  }

  return data.length ? { event, data: data.join("\n") } : null;
}

export type StreamHandle = { close: () => void };

/**
 * Connects and re-connects with backoff, calling onEvent for each frame.
 *
 * Backoff matters on a phone: the radio drops constantly, and an unbounded
 * reconnect loop would drain the battery of someone who left the app open.
 */
export function openEventStream(options: {
  baseUrl: string;
  token: string;
  deviceKeyId: string;
  onEvent: (event: SseEvent) => void;
  onStateChange?: (state: "connecting" | "open" | "closed") => void;
  fetchImpl?: typeof fetch;
}): StreamHandle {
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  let closed = false;
  let attempt = 0;

  const run = async (): Promise<void> => {
    while (!closed) {
      options.onStateChange?.("connecting");
      try {
        const url =
          `${options.baseUrl.replace(/\/+$/, "")}/api/ext/stream` +
          `?deviceKeyId=${encodeURIComponent(options.deviceKeyId)}`;

        const response = await fetchImpl(url, {
          headers: { Authorization: `Bearer ${options.token}`, Accept: "text/event-stream" },
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          throw new Error(`stream failed: ${response.status}`);
        }

        attempt = 0;
        options.onStateChange?.("open");

        for await (const event of parseSseStream(toAsyncIterable(response.body))) {
          if (closed) {
            break;
          }
          options.onEvent(event);
        }
      } catch {
        if (closed) {
          break;
        }
      }

      attempt += 1;
      await delay(Math.min(1000 * 2 ** Math.min(attempt, 5), 30_000));
    }

    options.onStateChange?.("closed");
  };

  void run();

  return {
    close: () => {
      closed = true;
      controller.abort();
    },
  };
}

async function* toAsyncIterable(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return;
      }
      if (value) {
        yield value;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
