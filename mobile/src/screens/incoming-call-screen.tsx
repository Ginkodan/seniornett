import { designScope } from "@mobile/components/design-scope";

/**
 * The phone ringing.
 *
 * Deliberately the whole screen and only two choices. Whoever is looking at it
 * is being interrupted, so there is nothing else to read and nothing else to
 * press, and the two buttons are far enough apart that a shaky hand cannot hit
 * the wrong one.
 */
export function IncomingCallScreen({
  callerName,
  onAccept,
  onDecline,
}: {
  callerName: string;
  onAccept: () => void;
  onDecline: () => void;
}): React.JSX.Element {
  return (
    <div className={`${designScope} sn-mobile-shell sn-mobile-incoming`} role="alertdialog" aria-labelledby="sn-ringing">
      <p className="sn-mobile-incoming-label">Anruf</p>
      <h2 id="sn-ringing" className="sn-mobile-incoming-name">
        {callerName}
      </h2>

      <div className="sn-mobile-incoming-actions">
        <button type="button" className="sn-button sn-button-primary sn-mobile-incoming-accept" onClick={onAccept}>
          Annehmen
        </button>
        <button type="button" className="sn-button sn-button-secondary sn-mobile-incoming-decline" onClick={onDecline}>
          Ablehnen
        </button>
      </div>
    </div>
  );
}
