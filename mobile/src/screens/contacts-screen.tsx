import { useCallback, useEffect, useState } from "react";

import type { ApiClient, Conversation } from "@mobile/lib/api-client";

/**
 * The home screen: who you can talk to, and the one action that adds someone.
 *
 * Contacts exist only because a code was scanned, so an empty list is the
 * normal first state and has to say what to do about it rather than looking
 * broken.
 */
export function ContactsScreen({
  api,
  guard,
  onOpenChat,
  onAddContact,
  onOpenCapabilities,
  onSignOut,
}: {
  api: ApiClient;
  guard: <T>(action: () => Promise<T>) => Promise<T | null>;
  onOpenChat: (contactId: string, contactName: string) => void;
  onAddContact: () => void;
  onOpenCapabilities: () => void;
  onSignOut: () => Promise<void>;
}): React.JSX.Element {
  const [contacts, setContacts] = useState<Conversation[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const result = await guard(() => api.conversations());
      if (result) {
        setContacts(result.contacts);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Die Liste konnte nicht geladen werden.");
    }
  }, [api, guard]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <button type="button" className="sn-button sn-button-primary" onClick={onAddContact}>
        Kontakt hinzufügen
      </button>

      {error && (
        <p className="sn-status sn-status-error" role="alert">
          {error}
        </p>
      )}

      {contacts === null && !error && <p>Einen Moment bitte.</p>}

      {contacts?.length === 0 && (
        <p className="sn-mobile-note">
          Sie haben noch keine Kontakte. Lassen Sie sich einen Code zeigen und tippen Sie oben auf „Kontakt
          hinzufügen“.
        </p>
      )}

      {contacts?.map((contact) => (
        <button
          key={contact.id}
          type="button"
          className="sn-mobile-row"
          onClick={() => onOpenChat(contact.id, contact.name)}
        >
          <span className="sn-mobile-row-name">{contact.name}</span>
          <span className="sn-mobile-row-detail">{contact.label ?? "Kontakt"}</span>
        </button>
      ))}

      <button type="button" className="sn-button sn-button-secondary" onClick={onOpenCapabilities}>
        Gerät prüfen
      </button>

      <button type="button" className="sn-button sn-button-quiet" onClick={() => void onSignOut()}>
        Abmelden
      </button>
    </>
  );
}
