"use client";

import React from "react";

/**
 * The tablet ringing.
 *
 * The whole panel, two answers, nothing else to press. Whoever sees this is
 * being interrupted and should not have to find the right control among
 * others.
 */
export function IncomingCall({
  callerName,
  onAccept,
  onDecline,
  busy,
  t,
}: {
  callerName: string;
  onAccept: () => void;
  onDecline: () => void;
  busy: boolean;
  t: (key: string) => string;
}): React.JSX.Element {
  return (
    <section className="social-hub-ringing" role="alertdialog" aria-labelledby="social-hub-ringing-name">
      <p className="social-hub-ringing-label">{t("socialHub.call.incoming")}</p>
      <h2 id="social-hub-ringing-name">{callerName}</h2>

      <div className="social-hub-ringing-actions">
        <button type="button" className="btn sn-button-primary social-hub-ringing-accept" onClick={onAccept} disabled={busy}>
          {t("socialHub.call.accept")}
        </button>
        <button type="button" className="btn sn-button-danger" onClick={onDecline} disabled={busy}>
          {t("socialHub.call.decline")}
        </button>
      </div>
    </section>
  );
}
