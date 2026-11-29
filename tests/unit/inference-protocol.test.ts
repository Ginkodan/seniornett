import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

/**
 * The wire contract with the model endpoint.
 *
 * This exists because all three parts of it changed at once -- host, auth and
 * protocol -- and nothing failed loudly: Lotti simply apologised to every
 * person who asked her anything, text and photos alike, for as long as the
 * mismatch lasted. A type error was impossible, because the request body is
 * JSON going out over the network.
 *
 * Asserted here against a stubbed fetch, so it costs milliseconds and no GPU.
 */
const fetchMock = vi.fn();

function jsonResponse(payload: unknown) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => "application/json" },
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  };
}

async function loadInference() {
  vi.resetModules();
  return import("@/lib/inference");
}

function lastRequest(): { url: string; body: Record<string, unknown>; headers: Record<string, string> } {
  const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  return {
    url,
    body: JSON.parse(init.body as string),
    headers: init.headers as Record<string, string>,
  };
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(jsonResponse({ choices: [{ message: { content: "Hallo" } }] }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("SENIORNETT_INFERENCE_URL", "https://inference.example.test");
  vi.stubEnv("SENIORNETT_INFERENCE_API_KEY", "test-key");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("inference wire protocol", () => {
  test("text asks the chat-completions endpoint and reads the answer back", async () => {
    const { inferText, readInferenceText } = await loadInference();

    const result = await inferText("Wie ist das Wetter?");

    const { url, body, headers } = lastRequest();
    expect(url).toBe("https://inference.example.test/v1/chat/completions");
    expect(body.messages).toEqual([{ role: "user", content: "Wie ist das Wetter?" }]);
    expect(headers.Authorization).toBe("Bearer test-key");
    expect(readInferenceText(result.payload)).toBe("Hallo");
  });

  test("an image becomes a vision request, not a text one", async () => {
    // The two paths differ only in the body, so a regression here would route
    // photos to a model that cannot see them and return a confident non-answer.
    const { inferImage } = await loadInference();

    await inferImage("Was ist das?", "data:image/png;base64,QUJD");

    const { body } = lastRequest();
    expect(body.model).toBe("benchly-vision");
    expect(body.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "Was ist das?" },
          { type: "image_url", image_url: { url: "data:image/png;base64,QUJD" } },
        ],
      },
    ]);
  });

  test("a bare base64 image is wrapped into a data URL the endpoint accepts", async () => {
    const { inferImage } = await loadInference();

    await inferImage("Was ist das?", "QUJD");

    const content = lastRequest().body.messages as Array<{ content: Array<{ image_url?: { url: string } }> }>;
    expect(content[0].content[1].image_url?.url).toBe("data:image/jpeg;base64,QUJD");
  });

  test("a configured URL that still points at the retired /infer path is corrected", async () => {
    // The endpoint used to be a single POST /infer. Deployments carrying the old
    // value must keep working rather than posting to /infer/v1/chat/completions.
    vi.stubEnv("SENIORNETT_INFERENCE_URL", "https://inference.example.test/infer");
    const { inferText } = await loadInference();

    await inferText("hallo");

    expect(lastRequest().url).toBe("https://inference.example.test/v1/chat/completions");
  });

  test("generation limits are sent under the names the endpoint uses", async () => {
    const { inferText } = await loadInference();

    await inferText("hallo", { generation_options: { max_new_tokens: 64, temperature: 0.3 } });

    const { body } = lastRequest();
    expect(body.max_tokens).toBe(64);
    expect(body.temperature).toBe(0.3);
    expect(body).not.toHaveProperty("max_new_tokens");
  });

  test("no token configured sends no empty Authorization header", async () => {
    // An empty bearer is rejected outright, which would be a worse failure than
    // an unauthenticated request to a local endpoint that wants none.
    vi.stubEnv("SENIORNETT_INFERENCE_API_KEY", "");
    const { inferText } = await loadInference();

    await inferText("hallo");

    expect(lastRequest().headers).not.toHaveProperty("Authorization");
  });

  test("embeddings go to the embeddings endpoint, not chat", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [{ embedding: [0.5, 0.25] }] }));
    const { embedText } = await loadInference();

    const result = await embedText("hallo");

    expect(lastRequest().url).toBe("https://inference.example.test/v1/embeddings");
    expect(lastRequest().body.input).toBe("hallo");
    expect(result.vector).toEqual([0.5, 0.25]);
  });
});
