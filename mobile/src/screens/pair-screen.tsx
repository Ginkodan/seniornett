import { useCallback, useEffect, useState } from "react";

import { decodeBase64Url } from "@/lib/crypto/e2ee";
import { pairingConfirmMac } from "@/lib/crypto/pairing-confirm";

import { QrCode } from "@mobile/components/qr-code";
import { QrScanner } from "@mobile/components/qr-scanner";
import type { ApiClient } from "@mobile/lib/api-client";
import type { StoredSession } from "@mobile/lib/session";

type Mode = "choose" | "show" | "scan" | "done";

/**
 * Adding a contact, from either side.
 *
 * Whoever shows the code is trusting their screen; whoever scans it is
 * trusting what the camera saw. The scanner takes the other person's key
 * straight out of the image, so even a compromised server cannot put itself
 * in between -- which is why the full key is in the QR rather than a short
 * fingerprint.
 */
export function PairScreen({
  api,
  guard,
  session,
  onDone,
}: {
  api: ApiClient;
  guard: <T>(action: () => Promise<T>) => Promise<T | null>;
  session: StoredSession;
  onDone: () => void;
}): React.JSX.Element {
  const [mode, setMode] = useState<Mode>("choose");
  const [invite, setInvite] = useState<{ token: string; payload: string } | null>(null);
  const [safety, setSafety] = useState<string | null>(null);
  const [peerName, setPeerName] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const showCode = useCallback(async () => {
    setStatus(null);
    setMode("show");
    try {
      const created = await guard(() => api.createPairingInvite({ deviceKeyId: session.deviceKeyId }));
      if (created) {
        setInvite({ token: created.token, payload: created.payload });
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Der Code konnte nicht erstellt werden.");
    }
  }, [api, guard, session.deviceKeyId]);

  // While the code is on screen, watch for it being scanned so the person
  // holding the phone sees the result without having to do anything.
  useEffect(() => {
    if (mode !== "show" || !invite) {
      return;
    }

    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const state = await api.pairingStatus(invite.token);
        if (cancelled || state.state !== "used") {
          return;
        }

        window.clearInterval(timer);
        setPeerName(state.peerUserId);
        setMode("done");
      } catch {
        // Keep polling; a transient failure here is not worth interrupting for.
      }
    }, 2000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [api, invite, mode]);

  const scanned = useCallback(
    async (payload: string) => {
      setMode("choose");
      setStatus("Einen Moment bitte.");
      try {
        const result = await guard(() =>
          api.redeemPairingInvite({
            payload,
            deviceKeyId: session.deviceKeyId,
            // Proves to the other side that this key came from whoever held
            // the code, which the server itself cannot fake.
            confirm: pairingConfirmMac(
              payload.split(":")[3] ?? "",
              decodeBase64Url(session.publicKey),
            ),
          }),
        );

        if (result) {
          setPeerName(result.contact.name);
          setSafety(result.safetyNumber);
          setStatus(null);
          setMode("done");
        }
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Der Code konnte nicht gelesen werden.");
      }
    },
    [api, guard, session.deviceKeyId, session.publicKey],
  );

  if (mode === "done") {
    return (
      <>
        <p>{peerName ? `${peerName} ist jetzt Ihr Kontakt.` : "Der Kontakt wurde hinzugefügt."}</p>
        {safety && (
          <>
            <p className="sn-mobile-note">
              Vergleichen Sie diese Zahl miteinander. Wenn sie auf beiden Geräten gleich ist, ist die Verbindung
              sicher.
            </p>
            <p className="sn-mobile-safety">{safety}</p>
          </>
        )}
        <button type="button" className="sn-button sn-button-primary" onClick={onDone}>
          Fertig
        </button>
      </>
    );
  }

  if (mode === "show") {
    return (
      <>
        <p>Lassen Sie diesen Code von der anderen Person scannen.</p>
        {invite ? <QrCode value={invite.payload} label="Code zum Hinzufügen eines Kontakts" /> : <p>Einen Moment bitte.</p>}
        <p className="sn-mobile-note">Der Code gilt zehn Minuten und kann nur einmal verwendet werden.</p>
        {status && (
          <p className="sn-status sn-status-error" role="alert">
            {status}
          </p>
        )}
        <button type="button" className="sn-button sn-button-secondary" onClick={() => setMode("choose")}>
          Zurück
        </button>
      </>
    );
  }

  if (mode === "scan") {
    return (
      <>
        <p>Halten Sie die Kamera auf den Code der anderen Person.</p>
        <QrScanner onResult={(value) => void scanned(value)} onError={(message) => setStatus(message)} />
        {status && (
          <p className="sn-status sn-status-error" role="alert">
            {status}
          </p>
        )}
        <button type="button" className="sn-button sn-button-secondary" onClick={() => setMode("choose")}>
          Abbrechen
        </button>
      </>
    );
  }

  return (
    <>
      <button type="button" className="sn-button sn-button-primary" onClick={() => setMode("scan")}>
        Code scannen
      </button>
      <button type="button" className="sn-button sn-button-secondary" onClick={() => void showCode()}>
        Meinen Code zeigen
      </button>
      {status && (
        <p className="sn-status" role="status">
          {status}
        </p>
      )}
    </>
  );
}
