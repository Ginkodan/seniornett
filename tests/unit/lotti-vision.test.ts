import { beforeEach, describe, expect, test, vi } from "vitest";

const inferImage = vi.fn();

vi.mock("@/lib/inference", () => ({ inferImage }));

/**
 * The "ask Lotti about this photo" path.
 *
 * What matters here is routing and failure behaviour, not model quality: an
 * image must reach the vision endpoint rather than the tool planner, and a
 * vision endpoint that is unavailable must still produce a sentence a person
 * can read while standing there holding a tablet.
 */
describe("lotti vision", () => {
  beforeEach(() => {
    inferImage.mockReset();
  });

  test("sends the photo to the vision endpoint with the question", async () => {
    inferImage.mockResolvedValue({ text: "Das ist ein Apfelkuchen." });
    const { askAboutImage } = await import("@/lib/chat/vision");

    const answer = await askAboutImage({
      message: "Was ist das?",
      imageBase64: "QUJD",
      language: "de",
    });

    expect(answer).toMatchObject({ ok: true, text: "Das ist ein Apfelkuchen." });
    const [prompt, image] = inferImage.mock.calls[0];
    expect(prompt).toContain("Was ist das?");
    expect(image).toBe("QUJD");
  });

  test("accepts a data URL as well as raw base64", async () => {
    // The browser's FileReader produces a data URL, so requiring callers to
    // strip it would be a trap worth avoiding.
    inferImage.mockResolvedValue({ text: "Ein Foto." });
    const { askAboutImage } = await import("@/lib/chat/vision");

    await askAboutImage({ message: "", imageBase64: "data:image/jpeg;base64,QUJD" });

    expect(inferImage.mock.calls[0][1]).toBe("QUJD");
  });

  test("asks what is in the picture when no question was typed", async () => {
    inferImage.mockResolvedValue({ text: "Ein Hund." });
    const { askAboutImage } = await import("@/lib/chat/vision");

    await askAboutImage({ message: "   ", imageBase64: "QUJD", language: "de" });

    expect(inferImage.mock.calls[0][0]).toContain("Was ist auf diesem Foto zu sehen?");
  });

  test("an unavailable vision model still gives the person a sentence", async () => {
    inferImage.mockRejectedValue(new Error("model not loaded"));
    const { askAboutImage } = await import("@/lib/chat/vision");

    const answer = await askAboutImage({ message: "Was ist das?", imageBase64: "QUJD", language: "de" });

    expect(answer.ok).toBe(false);
    expect(answer.text).toMatch(/Foto/);
  });

  test("falls back when the model answers with nothing", async () => {
    inferImage.mockResolvedValue({ text: "   " });
    const { askAboutImage } = await import("@/lib/chat/vision");

    await expect(askAboutImage({ message: "x", imageBase64: "QUJD" })).resolves.toMatchObject({ ok: false });
  });
});
