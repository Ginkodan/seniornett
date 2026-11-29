import type { SealedEnvelope } from "@/lib/crypto/e2ee";

/**
 * Thin client over the server's Bearer-authenticated /api/ext surface.
 *
 * Every method is a plain function of (baseUrl, token, args) so the whole
 * thing is testable in Node with a stubbed fetch, with no browser and no
 * component tree involved.
 */

export class SessionExpiredError extends Error {
  constructor() {
    super("Die Anmeldung ist abgelaufen.");
    this.name = "SessionExpiredError";
  }
}

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly data: Record<string, unknown>;

  constructor(status: number, body: Record<string, unknown>) {
    const message = typeof body.error === "string" ? body.error : `Serverfehler (${status})`;
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = typeof body.error === "string" ? body.error : undefined;
    this.data = body;
  }
}

export type DeviceKey = {
  deviceKeyId: string;
  userId: string;
  publicKey: string;
  label: string;
  platform: string;
};

export type Conversation = {
  id: string;
  name: string;
  role: string;
  label: string | null;
  messages: { id: string; senderId: string; role: "own" | "other"; text: string; timestamp: string }[];
};

export type EnvelopeRecord = {
  messageId: string;
  senderId: string;
  recipientId: string;
  senderDeviceKeyId: string | null;
  timestamp: string;
  envelope: SealedEnvelope;
};

export function resolveApiBase(): string {
  // Read through a cast rather than Vite's ImportMetaEnv: this module is also
  // unit-tested from the Next project's tsconfig, which does not pull in
  // vite/client types.
  const env = import.meta.env as unknown as Record<string, string | undefined> | undefined;
  return (env?.VITE_SENIORNETT_API_BASE ?? "http://10.0.2.2:5176").replace(/\/+$/, "");
}

export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

export async function apiFetch<T>(
  options: { baseUrl: string; token?: string; path: string; method?: "GET" | "POST"; body?: unknown },
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  const response = await fetchImpl(joinUrl(options.baseUrl, options.path), {
    method: options.method ?? "GET",
    headers: {
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  if (response.status === 401) {
    throw new SessionExpiredError();
  }

  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;

  if (!response.ok) {
    throw new ApiRequestError(response.status, payload);
  }

  return payload as T;
}

export function createApiClient(baseUrl: string, token: string, fetchImpl: typeof fetch = fetch) {
  const call = <T>(path: string, method: "GET" | "POST" = "GET", body?: unknown) =>
    apiFetch<T>({ baseUrl, token, path, method, body }, fetchImpl);

  return {
    publishDeviceKey: (input: { publicKey: string; label: string; platform: string }) =>
      call<DeviceKey>("/api/ext/keys", "POST", input),

    listDeviceKeys: (userId: string) =>
      call<{ userId: string; deviceKeys: DeviceKey[] }>(`/api/ext/keys?userId=${encodeURIComponent(userId)}`),

    createPairingInvite: (input: { deviceKeyId: string; label?: string }) =>
      call<{ token: string; payload: string; expiresAt: string }>("/api/ext/pairing/invites", "POST", input),

    redeemPairingInvite: (input: { payload: string; deviceKeyId: string; confirm: string }) =>
      call<{ contact: { id: string; name: string; role: string }; deviceKeys: DeviceKey[]; safetyNumber: string }>(
        "/api/ext/pairing/redeem",
        "POST",
        input,
      ),

    pairingStatus: (pairingToken: string) =>
      call<{ state: "pending" | "used" | "expired"; peerUserId: string | null; confirm: string | null }>(
        `/api/ext/pairing/status?token=${encodeURIComponent(pairingToken)}`,
      ),

    conversations: () => call<{ user: { id: string; name: string }; contacts: Conversation[] }>("/api/ext/conversations"),

    sendEncrypted: (input: {
      to: string;
      senderDeviceKeyId: string;
      envelopes: { deviceKeyId: string; recipientUserId: string; envelope: SealedEnvelope }[];
      attachmentIds?: string[];
    }) => call<{ id: string; timestamp: string }>("/api/ext/messages/encrypted", "POST", input),

    envelopes: (deviceKeyId: string, sinceId?: string) =>
      call<{ envelopes: EnvelopeRecord[]; nextSinceId: string | null }>(
        `/api/ext/messages/envelopes?deviceKeyId=${encodeURIComponent(deviceKeyId)}` +
          (sinceId ? `&sinceId=${encodeURIComponent(sinceId)}` : ""),
      ),

    /** Uploads an already-encrypted SNA1 frame; the server sees opaque bytes. */
    uploadAttachment: async (blob: Uint8Array, thumb?: Uint8Array) => {
      const form = new FormData();
      form.append("blob", new Blob([blob as BlobPart], { type: "application/octet-stream" }), "blob.bin");
      if (thumb?.byteLength) {
        form.append("thumb", new Blob([thumb as BlobPart], { type: "application/octet-stream" }), "thumb.bin");
      }

      const response = await fetchImpl(joinUrl(baseUrl, "/api/ext/attachments"), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      if (response.status === 401) {
        throw new SessionExpiredError();
      }
      const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (!response.ok) {
        throw new ApiRequestError(response.status, payload);
      }
      return payload as { id: string; byteSize: number };
    },

    downloadAttachment: async (id: string, variant: "blob" | "thumb" = "blob") => {
      const response = await fetchImpl(
        joinUrl(baseUrl, `/api/ext/attachments/${encodeURIComponent(id)}?variant=${variant}`),
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (response.status === 401) {
        throw new SessionExpiredError();
      }
      if (!response.ok) {
        throw new ApiRequestError(response.status, {});
      }
      return new Uint8Array(await response.arrayBuffer());
    },

    callToken: (withUserId: string) =>
      call<{ token: string; url: string; room: string }>("/api/ext/calls/token", "POST", { with: withUserId }),

    // Answering is its own operation: minting a fresh token re-rang the
    // caller and swapped the two sides of the call.
    answerCall: (room: string) =>
      call<{ token: string; url: string; room: string }>("/api/ext/calls/answer", "POST", { room }),

    endCall: (room: string) => call<{ ok: true }>("/api/ext/calls/end", "POST", { room }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
