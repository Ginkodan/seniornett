import { describe, expect, test, vi } from "vitest";

import { ApiRequestError, SessionExpiredError, apiFetch, joinUrl } from "@mobile/lib/api-client";

/**
 * Contract between the Android client and the server's /api/ext surface.
 * Mocked at fetch, so these run in milliseconds and still pin the pieces that
 * would break silently: the bearer header, the 401 contract, and the error
 * shape withIdentity actually returns.
 */
function respondWith(status: number, body: unknown) {
  return vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }),
  );
}

describe("mobile api client", () => {
  test("joins base and path without doubling or dropping slashes", () => {
    expect(joinUrl("https://seniornett.ch/", "/api/ext/keys")).toBe("https://seniornett.ch/api/ext/keys");
    expect(joinUrl("https://seniornett.ch", "api/ext/keys")).toBe("https://seniornett.ch/api/ext/keys");
  });

  test("sends the bearer token on every authenticated call", async () => {
    const fetchImpl = respondWith(200, { ok: true });

    await apiFetch({ baseUrl: "https://x.test", token: "tok", path: "/api/ext/conversations" }, fetchImpl);

    const init = fetchImpl.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  test("a 401 becomes SessionExpiredError so the app can re-enrol", async () => {
    const fetchImpl = respondWith(401, { error: "unauthorized" });

    await expect(
      apiFetch({ baseUrl: "https://x.test", token: "stale", path: "/api/ext/conversations" }, fetchImpl),
    ).rejects.toBeInstanceOf(SessionExpiredError);
  });

  test("surfaces the server's German message rather than a status code", async () => {
    // withIdentity returns { error: "<message>" }, and that message is written
    // for the person holding the phone.
    const fetchImpl = respondWith(400, { error: "Diese Person ist nicht fuer den Chat freigegeben." });

    await expect(
      apiFetch({ baseUrl: "https://x.test", token: "t", path: "/api/ext/messages/encrypted", method: "POST", body: {} }, fetchImpl),
    ).rejects.toThrow("Diese Person ist nicht fuer den Chat freigegeben.");
  });

  test("keeps the stale-key payload so the client can retry with fresh keys", async () => {
    const deviceKeys = [{ deviceKeyId: "d1", userId: "u1", publicKey: "k1" }];
    const fetchImpl = respondWith(409, { error: "stale_device_keys", deviceKeys });

    const failure = await apiFetch(
      { baseUrl: "https://x.test", token: "t", path: "/api/ext/messages/encrypted", method: "POST", body: {} },
      fetchImpl,
    ).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApiRequestError);
    expect((failure as ApiRequestError).data.deviceKeys).toEqual(deviceKeys);
  });

  test("omits the content-type header when there is no body", async () => {
    const fetchImpl = respondWith(200, {});

    await apiFetch({ baseUrl: "https://x.test", token: "t", path: "/api/ext/keys?userId=u" }, fetchImpl);

    const init = fetchImpl.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
  });
});
