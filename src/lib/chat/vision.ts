import { inferImage } from "@/lib/inference";
import { normalizeLanguage } from "@/lib/i18n";

/**
 * Answering a question about a photo the user just took.
 *
 * The self-hosted inference endpoint has accepted an image alongside the
 * prompt all along, and inferImage() has existed unused in src/lib/inference.ts
 * since it was written. This is the first caller.
 *
 * The MCP tool loop is bypassed on purpose: none of the tools (weather,
 * timetable, web search) can see an image, so running the planner over a
 * photo would spend several round trips to conclude it should answer
 * directly. A single vision call is both faster and more predictable.
 */

const COPY = {
  de: {
    instruction: [
      "Du bist Lotti und schaust dir ein Foto an, das die Person gerade aufgenommen hat.",
      "Antworte in einfachen, ruhigen Sätzen und in Du-Form.",
      "Beschreibe nur, was wirklich zu sehen ist. Wenn du etwas nicht erkennen kannst, sage das ehrlich.",
      "Gib keine medizinischen, rechtlichen oder finanziellen Ratschläge.",
      "Keine Links.",
    ].join(" "),
    fallbackQuestion: "Was ist auf diesem Foto zu sehen?",
    failure: "Ich konnte das Foto gerade nicht anschauen. Bitte versuche es noch einmal.",
  },
  fr: {
    instruction: [
      "Tu es Lotti et tu regardes une photo que la personne vient de prendre.",
      "Réponds avec des phrases simples et calmes, en tutoyant.",
      "Décris seulement ce qui est vraiment visible. Si tu ne reconnais pas quelque chose, dis-le honnêtement.",
      "Ne donne aucun conseil médical, juridique ou financier.",
      "Pas de liens.",
    ].join(" "),
    fallbackQuestion: "Qu'est-ce qu'on voit sur cette photo ?",
    failure: "Je n'ai pas pu regarder la photo. Essaie encore une fois.",
  },
} as const;

export type VisionAnswer = { ok: boolean; text: string; source: string };

export async function askAboutImage(args: {
  message: string;
  imageBase64: string;
  language?: string;
}): Promise<VisionAnswer> {
  const locale = normalizeLanguage(args.language) === "fr" ? "fr" : "de";
  const copy = COPY[locale];
  const question = args.message.trim() || copy.fallbackQuestion;

  // A data: URL is passed through whole rather than unwrapped: it carries the
  // media type, and the camera on the tablet produces PNG while the one on the
  // phone produces JPEG. Dropping it would force a guess at the type, leaving
  // the model to sniff the bytes instead of being told.
  const image = args.imageBase64.startsWith("data:") ? args.imageBase64 : `data:image/jpeg;base64,${args.imageBase64}`;

  if (!image.slice(image.indexOf(",") + 1)) {
    return { ok: false, text: copy.failure, source: "vision" };
  }

  try {
    const result = await inferImage(`${copy.instruction}\n\nFrage: ${question}`, image, {
      generation_options: { max_new_tokens: 400, temperature: 0.3 },
    });

    const text = (result.text ?? "").trim();
    return text ? { ok: true, text, source: "vision" } : { ok: false, text: copy.failure, source: "vision" };
  } catch {
    // The endpoint may not have a vision model loaded. The person is standing
    // there holding a tablet, so they get a sentence, not a stack trace.
    return { ok: false, text: copy.failure, source: "vision" };
  }
}
