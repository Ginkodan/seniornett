"use client";

import Link from "next/link";
import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useAppState } from "@/components/app-provider";
import { Button, SeniorNetPage } from "@/components/ui";
import { ensureTabletDeviceKey } from "@/lib/chat/tablet-identity";

type InviteAction = (input: {
  deviceKeyId: string;
  purpose?: "contact" | "enrolment";
  label?: string;
}) => Promise<{ token: string; payload: string; expiresAt: string }>;

type PublishAction = (input: { publicKey: string; label?: string }) => Promise<{ deviceKeyId: string }>;

type StatusAction = (input: { token: string }) => Promise<{ state: "pending" | "used" | "expired" }>;

type Purpose = "contact" | "enrolment";

/**
 * Shows the code someone else scans.
 *
 * Two purposes, deliberately on one screen with one choice between them: add
 * somebody who already has the app, or set up a new phone for a family
 * member. Those are the same gesture to the person holding the tablet, and
 * splitting them across routes would be a distinction only the system cares
 * about.
 *
 * Choosing and showing are separate steps on purpose. Each code mints a device
 * key and burns an invite, so tapping a choice must not be what spends one --
 * and the two choices used to lead to near-identical screens with no way to
 * tell beforehand which was the right one. The confirm step is where the
 * difference gets explained and where the person decides.
 *
 * The device key this screen publishes is the same one the chat decrypts
 * with; see src/lib/chat/tablet-identity.ts, which owns it.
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
  const { t } = useAppState();
  const [purpose, setPurpose] = useState<Purpose | null>(null);
  const [invite, setInvite] = useState<{ token: string; payload: string } | null>(null);
  const [svg, setSvg] = useState<{ size: number; cells: boolean[] } | null>(null);
  const [scanned, setScanned] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ensureDeviceKey = useCallback(
    async (): Promise<string> => (await ensureTabletDeviceKey(publishDeviceKeyAction)).deviceKeyId,
    [publishDeviceKeyAction],
  );

  // Nothing on this screen was guarded, and showing a code mints a device key
  // and burns an invite. A second tap did both again. The key itself is
  // protected in tablet-identity now; this stops the wasted invites and, more
  // importantly, gives the person something to look at while the first tap is
  // still working.
  //
  // The ref is what actually guards: state only stops a second tap once a
  // render has landed in between, and the taps we are worried about are the
  // ones that arrive too close together for that.
  const running = useRef(false);
  const [pending, setPending] = useState(false);

  const showCode = useCallback(
    async (next: Purpose) => {
      if (running.current) {
        return;
      }
      running.current = true;
      setPending(true);
      setError(null);
      setScanned(false);

      try {
        const deviceKeyId = await ensureDeviceKey();
        const created = await createInviteAction({ deviceKeyId, purpose: next });
        setInvite({ token: created.token, payload: created.payload });
        const matrix = QRCode.create(created.payload, { errorCorrectionLevel: "M" });
        setSvg({ size: matrix.modules.size, cells: Array.from(matrix.modules.data, (bit) => Boolean(bit)) });
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : t("pairing.createFailed"));
      } finally {
        running.current = false;
        setPending(false);
      }
    },
    [createInviteAction, ensureDeviceKey, t],
  );

  const restart = useCallback(() => {
    setPurpose(null);
    setInvite(null);
    setSvg(null);
    setScanned(false);
    setError(null);
  }, []);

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

  const body = () => {
    if (scanned) {
      return (
        <div className="pairing-screen">
          <p className="pairing-done">{t("pairing.doneTitle")}</p>
          <p className="pairing-note">{t("pairing.doneNote")}</p>
          <Link className="sn-button sn-button-primary sn-button-lg pairing-link" href="/social-hub">
            {t("pairing.doneToHub")}
          </Link>
          <Button variant="secondary" onClick={restart}>
            {t("pairing.doneAgain")}
          </Button>
        </div>
      );
    }

    if (!purpose) {
      return (
        <div className="pairing-screen">
          <p className="pairing-lead">{t("pairing.chooseLead")}</p>
          <button type="button" className="pairing-choice" onClick={() => setPurpose("contact")}>
            <span className="pairing-choice-title">{t("pairing.contactTitle")}</span>
            <span className="pairing-choice-note">{t("pairing.contactNote")}</span>
          </button>
          <button type="button" className="pairing-choice" onClick={() => setPurpose("enrolment")}>
            <span className="pairing-choice-title">{t("pairing.enrolmentTitle")}</span>
            <span className="pairing-choice-note">{t("pairing.enrolmentNote")}</span>
          </button>
          {error ? <p className="pairing-error">{error}</p> : null}
        </div>
      );
    }

    // Chosen, but nothing minted yet. This is the step that says what is about
    // to happen, because a code is spent the moment it is shown.
    if (!invite) {
      return (
        <div className="pairing-screen">
          <p className="pairing-lead">
            {purpose === "enrolment" ? t("pairing.enrolmentTitle") : t("pairing.contactTitle")}
          </p>
          <p>{t("pairing.confirmLead")}</p>
          <p className="pairing-note">{t("pairing.confirmNote")}</p>
          {error ? <p className="pairing-error">{error}</p> : null}
          <Button variant="primary" size="lg" onClick={() => void showCode(purpose)} disabled={pending}>
            {pending ? t("pairing.pending") : t("pairing.confirmAction")}
          </Button>
          <Button variant="secondary" onClick={restart} disabled={pending}>
            {t("pairing.back")}
          </Button>
        </div>
      );
    }

    return (
      <div className="pairing-screen">
        <p>{purpose === "enrolment" ? t("pairing.showEnrolment") : t("pairing.showContact")}</p>

        {squares ? (
          <svg
            className="pairing-qr"
            viewBox={`0 0 ${squares.total} ${squares.total}`}
            role="img"
            aria-label={t("pairing.codeAria")}
            shapeRendering="crispEdges"
            data-sn-pairing-payload={invite.payload}
          >
            <rect x={0} y={0} width={squares.total} height={squares.total} fill="#fff" />
            <g fill="#000">{squares.rects}</g>
          </svg>
        ) : (
          <p>{t("pairing.pending")}</p>
        )}

        <p className="pairing-note" role="status">
          {t("pairing.waiting")}
        </p>
        <p className="pairing-note">{t("pairing.codeNote")}</p>
        {error ? <p className="pairing-error">{error}</p> : null}

        <Button variant="secondary" onClick={restart}>
          {t("pairing.back")}
        </Button>
      </div>
    );
  };

  return (
    <SeniorNetPage title={t("pairing.title")} subtitle={t("pairing.subtitle")} tone="violet">
      {body()}
    </SeniorNetPage>
  );
}
