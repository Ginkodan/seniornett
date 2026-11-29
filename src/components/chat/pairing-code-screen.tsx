"use client";

import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useState } from "react";

import { encodeBase64Url, generateDeviceKeyPair } from "@/lib/crypto/e2ee";

type InviteAction = (input: {
  deviceKeyId: string;
  purpose?: "contact" | "enrolment";
  label?: string;
}) => Promise<{ token: string; payload: string; expiresAt: string }>;

type PublishAction = (input: { publicKey: string; label?: string }) => Promise<{ deviceKeyId: string }>;

type StatusAction = (input: { token: string }) => Promise<{ state: "pending" | "used" | "expired" }>;

const STORAGE_KEY = "seniornett.device-key.v1";

/**
 * Shows the code someone else scans.
 *
 * Two purposes, deliberately on one screen with one choice between them: add
 * somebody who already has the app, or set up a new phone for a family
 * member. Those are the same gesture to the person holding the tablet, and
 * splitting them across routes would be a distinction only the system cares
 * about.
 *
 * The tablet's private key lives in localStorage. That is a real limitation,
 * stated plainly: anything able to run script on this origin could read it.
 * The app ships no CSP today, and adding one is the single highest-value
 * hardening left for the browser side.
 */
export function PairingCodeScreen({
  createInviteAction,
  publishDeviceKeyAction,
  getStatusAction,
}: {
  createInviteAction: InviteAction;
  publishDeviceKeyAction: PublishAction;
  getStatusAction: StatusAction;
}) {
  const [purpose, setPurpose] = useState<"contact" | "enrolment" | null>(null);
  const [invite, setInvite] = useState<{ token: string; payload: string } | null>(null);
  const [svg, setSvg] = useState<{ size: number; cells: boolean[] } | null>(null);
  const [scanned, setScanned] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ensureDeviceKey = useCallback(async (): Promise<string> => {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as { deviceKeyId: string };
      return parsed.deviceKeyId;
    }

    const pair = generateDeviceKeyPair();
    const published = await publishDeviceKeyAction({ publicKey: encodeBase64Url(pair.publicKey), label: "Tablet" });
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        deviceKeyId: published.deviceKeyId,
        publicKey: encodeBase64Url(pair.publicKey),
        privateKey: encodeBase64Url(pair.privateKey),
      }),
    );
    return published.deviceKeyId;
  }, [publishDeviceKeyAction]);

  const start = useCallback(
    async (next: "contact" | "enrolment") => {
      setError(null);
      setScanned(false);
      setPurpose(next);

      try {
        const deviceKeyId = await ensureDeviceKey();
        const created = await createInviteAction({ deviceKeyId, purpose: next });
        setInvite({ token: created.token, payload: created.payload });

        const matrix = QRCode.create(created.payload, { errorCorrectionLevel: "M" });
        setSvg({ size: matrix.modules.size, cells: Array.from(matrix.modules.data, (bit) => Boolean(bit)) });
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Der Code konnte nicht erstellt werden.");
      }
    },
    [createInviteAction, ensureDeviceKey],
  );

  // Watch for the code being used, so the tablet confirms by itself instead of
  // leaving the person wondering whether it worked.
  useEffect(() => {
    if (!invite || scanned) {
      return;
    }

    const timer = window.setInterval(async () => {
      try {
        const state = await getStatusAction({ token: invite.token });
        if (state.state === "used") {
          setScanned(true);
        }
      } catch {
        // Keep waiting; a transient failure is not worth interrupting for.
      }
    }, 2000);

    return () => window.clearInterval(timer);
  }, [getStatusAction, invite, scanned]);

  const squares = useMemo(() => {
    if (!svg) {
      return null;
    }
    // The QR specification requires a four-module quiet zone. Two looked
    // fine by eye but decoders reject it: jsQR failed on a screenshot of
    // the rendered code, which is how this was caught.
    const quiet = 4;
    const total = svg.size + quiet * 2;
    const rects: React.JSX.Element[] = [];
    for (let row = 0; row < svg.size; row += 1) {
      for (let column = 0; column < svg.size; column += 1) {
        if (svg.cells[row * svg.size + column]) {
          rects.push(<rect key={`${row}-${column}`} x={column + quiet} y={row + quiet} width={1} height={1} />);
        }
      }
    }
    return { total, rects };
  }, [svg]);

  if (scanned) {
    return (
      <div className="pairing-screen">
        <p className="pairing-done">Fertig. Der Code wurde verwendet.</p>
        <button className="btn btn-primary" onClick={() => void start(purpose ?? "contact")}>
          Neuen Code zeigen
        </button>
      </div>
    );
  }

  if (!purpose) {
    return (
      <div className="pairing-screen">
        <button className="btn btn-primary pairing-choice" onClick={() => void start("contact")}>
          Jemanden hinzufügen, der die App schon hat
        </button>
        <button className="btn pairing-choice" onClick={() => void start("enrolment")}>
          Ein neues Handy einrichten
        </button>
        {error && <p className="pairing-error">{error}</p>}
      </div>
    );
  }

  return (
    <div className="pairing-screen">
      <p>
        {purpose === "enrolment"
          ? "Die andere Person öffnet die App und scannt diesen Code."
          : "Lassen Sie diesen Code scannen."}
      </p>

      {squares ? (
        <svg
          className="pairing-qr"
          viewBox={`0 0 ${squares.total} ${squares.total}`}
          role="img"
          aria-label="Code zum Scannen"
          shapeRendering="crispEdges"
          data-sn-pairing-payload={invite?.payload}
        >
          <rect x={0} y={0} width={squares.total} height={squares.total} fill="#fff" />
          <g fill="#000">{squares.rects}</g>
        </svg>
      ) : (
        <p>Einen Moment bitte.</p>
      )}

      <p className="pairing-note">Der Code gilt zehn Minuten und kann nur einmal verwendet werden.</p>
      {error && <p className="pairing-error">{error}</p>}

      <button className="btn" onClick={() => setPurpose(null)}>
        Zurück
      </button>
    </div>
  );
}
