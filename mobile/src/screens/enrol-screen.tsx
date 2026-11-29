import { designScope } from "@mobile/components/design-scope";
import { useCallback, useState } from "react";

import { QrScanner } from "@mobile/components/qr-scanner";
import { apiFetch } from "@mobile/lib/api-client";
import { createDeviceIdentity } from "@mobile/lib/e2ee-client";
import type { StoredSession } from "@mobile/lib/session";

/**
 * First run: scan the code shown on the senior's tablet.
 *
 * There is no password and no phone number. The code both creates the account
 * and makes the two people contacts, so a new user is only ever created
 * because somebody already inside the system deliberately invited them.
 */
export function EnrolScreen({
  baseUrl,
  onEnrolled,
}: {
  baseUrl: string;
  onEnrolled: (session: StoredSession) => Promise<void>;
}): React.JSX.Element {
  const [scanning, setScanning] = useState(false);
  const [name, setName] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const enrol = useCallback(
    async (payload: string) => {
      setScanning(false);
      setBusy(true);
      setStatus("Einen Moment bitte.");

      const identity = createDeviceIdentity();

      try {
        const result = await apiFetch<{
          token: string;
          user: { id: string; language: string };
          deviceKey: { deviceKeyId: string };
          invitedBy: { name: string };
          safetyNumber: string;
        }>({
          baseUrl,
          path: "/api/auth/enrol",
          method: "POST",
          body: {
            payload,
            publicKey: identity.publicKey,
            displayName: name.trim() || undefined,
            label: "Handy",
            platform: "android",
          },
        });

        await onEnrolled({
          token: result.token,
          userId: result.user.id,
          language: result.user.language,
          deviceKeyId: result.deviceKey.deviceKeyId,
          publicKey: identity.publicKey,
          privateKey: identity.privateKey,
        });
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Das hat nicht geklappt.");
      } finally {
        setBusy(false);
      }
    },
    [baseUrl, name, onEnrolled],
  );

  return (
    <div className={`${designScope} sn-mobile-shell`}>
      <header className="sn-mobile-header">
        <h1 className="sn-mobile-title">SeniorNett Chat</h1>
      </header>

      <main className="sn-mobile-main">
        <p>
          Lassen Sie sich auf dem Tablet den Anmelde-Code zeigen und scannen Sie ihn mit der Kamera.
        </p>

        <label className="sn-field">
          <span className="sn-field-label">Ihr Name</span>
          <input
            className="sn-input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Zum Beispiel Anna"
            autoComplete="name"
          />
        </label>

        {scanning ? (
          <>
            <QrScanner onResult={(value) => void enrol(value)} onError={(message) => setStatus(message)} />
            <button type="button" className="sn-button sn-button-secondary" onClick={() => setScanning(false)}>
              Abbrechen
            </button>
          </>
        ) : (
          <button
            type="button"
            className="sn-button sn-button-primary"
            onClick={() => {
              setStatus(null);
              setScanning(true);
            }}
            disabled={busy}
          >
            Code scannen
          </button>
        )}

        {status && (
          <p className="sn-status" role="status">
            {status}
          </p>
        )}
      </main>
    </div>
  );
}
