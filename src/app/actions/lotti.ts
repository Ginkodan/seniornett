"use server";

import { askCompanionMessage } from "@/lib/chat/assistant";
import { normalizeLanguage } from "@/lib/i18n";
import type { McpRuntimeContext } from "@/lib/mcp";

export async function askLottiAction(
  message: string,
  history: Array<{ role: "user" | "assistant"; text: string }> = [],
  language?: string,
  runtime?: McpRuntimeContext
) {
  const trimmedMessage = (message || "").trim();
  const locale = normalizeLanguage(language);
  const languageKey = locale === "fr" ? "fr" : "de";

  // A photo on its own is a complete question -- "what is this?" is implied,
  // and asking a senior to type something before Lotti will look at the
  // picture they just took would be a pointless hurdle.
  if (!trimmedMessage && !runtime?.image?.base64) {
    return {
      ok: false,
      text: languageKey === "fr" ? "Veuillez d'abord écrire une question à Lotti." : "Schreib bitte zuerst eine Frage an Lotti.",
      source: "validation",
    };
  }

  const result = await askCompanionMessage(trimmedMessage, history, languageKey, runtime);
  return result;
}
