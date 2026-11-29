import { useState } from "react";

import { CAPABILITY_PROBES, isNative, type CapabilityId, type CapabilityState } from "@mobile/native/capabilities";

const LABELS: Record<CapabilityId, { title: string; why: string }> = {
  location: {
    title: "Standort",
    why: "SeniorNett braucht Ihren Standort, um Ihnen den Weg zu zeigen.",
  },
  camera: {
    title: "Kamera",
    why: "Für Fotos und zum Scannen von Codes.",
  },
  audio: {
    title: "Mikrofon",
    why: "Für Sprachnachrichten und Anrufe.",
  },
  wifi: {
    title: "WLAN",
    why: "Zeigt an, mit welchem Netzwerk Sie verbunden sind.",
  },
  bluetooth: {
    title: "Bluetooth",
    why: "Für Hörgeräte und Lautsprecher in der Nähe.",
  },
};

const ORDER: CapabilityId[] = ["location", "camera", "audio", "wifi", "bluetooth"];

/**
 * Device permissions, one card each.
 *
 * Nothing is requested on entry: each permission is asked for only when the
 * person presses the button next to the reason it is needed. Every state says
 * in words what it is, never colour alone, and a refusal stays recoverable
 * rather than becoming a dead end.
 */
export function CapabilitiesScreen(): React.JSX.Element {
  const [states, setStates] = useState<Partial<Record<CapabilityId, CapabilityState>>>({});

  const run = async (id: CapabilityId): Promise<void> => {
    setStates((previous) => ({ ...previous, [id]: { status: "working" } }));
    const result = await CAPABILITY_PROBES[id]();
    setStates((previous) => ({ ...previous, [id]: result }));
  };

  return (
    <>
      {!isNative() && (
        <p className="sn-mobile-note">
          Im Browser sind nur Kamera und Mikrofon verfügbar. In der App funktionieren alle Punkte.
        </p>
      )}

      {ORDER.map((id) => {
        const state = states[id] ?? { status: "idle" as const };
        return (
          <section key={id} className="sn-card" aria-labelledby={`cap-${id}`}>
            <h2 id={`cap-${id}`} className="sn-mobile-row-name">
              {LABELS[id].title}
            </h2>
            <p className="sn-mobile-note">{LABELS[id].why}</p>

            <p role="status" data-testid={`cap-${id}-status`} data-status={state.status}>
              {describe(state)}
            </p>

            <button
              type="button"
              className="sn-button sn-button-primary"
              onClick={() => void run(id)}
              disabled={state.status === "working"}
            >
              {state.status === "idle" ? "Erlauben" : "Nochmals prüfen"}
            </button>
          </section>
        );
      })}
    </>
  );
}

function describe(state: CapabilityState): string {
  switch (state.status) {
    case "idle":
      return "Noch nicht geprüft.";
    case "working":
      return "Wird geprüft …";
    case "granted":
      return `Bereit. ${state.detail}`;
    case "denied":
      return `Nicht erlaubt. ${state.detail}`;
    case "blocked":
      return `Gesperrt. ${state.detail} Sie können das in den Einstellungen ändern.`;
    case "no-answer":
      // No prefix: the detail already says what happened and what to try.
      return state.detail;
    case "unavailable":
      return state.detail;
  }
}
