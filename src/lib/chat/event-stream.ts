import { Client } from "pg";

import { getPool } from "@/lib/db";
import type { RequestIdentity } from "@/lib/request-auth";

/**
 * The chat event stream, independent of how the caller proved who they are.
 *
 * Two routes serve this: the phone reaches it over the public API with a
 * bearer token, the tablet over the VPN with identity headers. The delivery
 * rules must be identical for both — who may see a message is not a property
 * of the transport — so they live here and each route supplies only an
 * already-authenticated identity.
 *
 * Each stream owns a dedicated pg Client running LISTEN: the shared pool
 * cannot be used for it, because LISTEN pins one long-lived connection.
 */
export type ChatEvent =
  | { scope: "private"; id: string; senderId: string; recipientId: string; text: string; timestamp: string }
  | { scope: "table"; id: string; topicId: string; senderId: string; text: string; timestamp: string }
  | {
      scope: "call";
      state: "ringing" | "answered" | "ended";
      room: string;
      from: string;
      to: string;
      url: string;
      fromName: string;
    };

/** Keeps proxies from closing an idle connection. */
const HEARTBEAT_MS = 25000;

/** How long a browser waits before reconnecting; ours to choose, not the UA's. */
const RETRY_MS = 3000;

export function sseHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    // Honoured per response, so the stream stays live even through a proxy
    // whose own proxy_buffering was never turned off.
    "X-Accel-Buffering": "no",
    ...extra,
  };
}

export function chatEventStream(req: Request, identity: RequestIdentity, headers: Record<string, string>): Response {
  const uid = identity.userId;
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  const encoder = new TextEncoder();
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let closed = false;

  async function shouldDeliver(event: ChatEvent): Promise<boolean> {
    if (event.scope === "private") {
      return event.senderId === uid || event.recipientId === uid;
    }
    if (event.scope === "call") {
      // Both sides, not just the callee: the caller has to learn that somebody
      // picked up or hung up, or their screen waits on a call that is over.
      return event.to === uid || event.from === uid;
    }
    const { rows } = await getPool().query(
      `SELECT 1 FROM table_chat_presence WHERE user_id = $1 AND topic_id = $2 LIMIT 1`,
      [uid, event.topicId],
    );
    return rows.length > 0;
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          /* controller already closed */
        }
      };
      const send = (event: string, data: unknown) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (heartbeat) clearInterval(heartbeat);
        client.removeAllListeners();
        client.end().catch(() => {});
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };

      client.on("notification", (msg) => {
        if (!msg.payload) return;
        let event: ChatEvent;
        try {
          event = JSON.parse(msg.payload) as ChatEvent;
        } catch {
          return;
        }
        void shouldDeliver(event)
          .then((ok) => {
            if (ok) send("message", event);
          })
          .catch(() => {});
      });
      client.on("error", cleanup);
      req.signal.addEventListener("abort", cleanup);

      try {
        await client.connect();
        await client.query("LISTEN chat_events");
      } catch {
        cleanup();
        return;
      }

      // Before anything else, so a reconnect happens on our schedule.
      write(`retry: ${RETRY_MS}\n\n`);
      send("ready", { userId: uid });
      heartbeat = setInterval(() => write(`: ping\n\n`), HEARTBEAT_MS);
    },
    cancel() {
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      client.removeAllListeners();
      client.end().catch(() => {});
    },
  });

  return new Response(stream, { headers: sseHeaders(headers) });
}
