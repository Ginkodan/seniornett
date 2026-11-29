import { designScope } from "@mobile/components/design-scope";
import { useCallback, useEffect, useMemo, useState } from "react";

import { createApiClient, resolveApiBase, SessionExpiredError } from "@mobile/lib/api-client";
import { createLocalSessionStore, type StoredSession } from "@mobile/lib/session";
import { useEventStream } from "@mobile/lib/use-event-stream";
import { CallScreen } from "@mobile/screens/call-screen";
import { CapabilitiesScreen } from "@mobile/screens/capabilities-screen";
import { ChatScreen } from "@mobile/screens/chat-screen";
import { ContactsScreen } from "@mobile/screens/contacts-screen";
import { EnrolScreen } from "@mobile/screens/enrol-screen";
import { IncomingCallScreen } from "@mobile/screens/incoming-call-screen";
import { PairScreen } from "@mobile/screens/pair-screen";

export type Screen =
  | { name: "contacts" }
  | { name: "chat"; contactId: string; contactName: string }
  | { name: "call"; contactId: string; contactName: string; autoJoin?: boolean }
  | { name: "pair" }
  | { name: "capabilities" };

const sessionStore = createLocalSessionStore(window.localStorage);

/**
 * Shell and navigation.
 *
 * One screen at a time with a single back action, matching the tablet app's
 * rule that home is always one step away. There is no nested navigation to
 * get lost in.
 */
export function App(): React.JSX.Element {
  const [session, setSession] = useState<StoredSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [screen, setScreen] = useState<Screen>({ name: "contacts" });

  const baseUrl = useMemo(() => resolveApiBase(), []);

  // One stream for the whole app: it both keeps an open conversation current
  // and rings the phone when somebody calls.
  const { messageTick, incomingCall, dismissCall } = useEventStream(session, baseUrl);
  const [callerName, setCallerName] = useState("");

  useEffect(() => {
    void sessionStore.get().then((stored) => {
      setSession(stored);
      setLoading(false);
    });
  }, []);

  const signOut = useCallback(async () => {
    await sessionStore.clear();
    setSession(null);
    setScreen({ name: "contacts" });
  }, []);

  const api = useMemo(
    () => (session ? createApiClient(baseUrl, session.token) : null),
    [baseUrl, session],
  );

  // The event carries a user id; the person needs a name. Looked up when the
  // phone starts ringing rather than kept in sync, because it is one request
  // and only ever needed at this moment.
  useEffect(() => {
    if (!incomingCall || !api) {
      return;
    }

    let cancelled = false;
    void api
      .conversations()
      .then(({ contacts }) => {
        const match = contacts.find((contact) => contact.id === incomingCall.from);
        if (!cancelled && match) {
          setCallerName(match.name);
        }
      })
      .catch(() => {
        // A name we cannot resolve still rings, just without one.
      });

    return () => {
      cancelled = true;
    };
  }, [incomingCall, api]);

  /**
   * Any expired session anywhere in the app lands the user back on enrolment
   * rather than leaving a screen that silently fails to load.
   */
  const guard = useCallback(
    async <T,>(action: () => Promise<T>): Promise<T | null> => {
      try {
        return await action();
      } catch (error) {
        if (error instanceof SessionExpiredError) {
          await signOut();
          return null;
        }
        throw error;
      }
    },
    [signOut],
  );

  if (loading) {
    return (
      <div className={`${designScope} sn-mobile-shell`}>
        <main className="sn-mobile-main">
          <p>Einen Moment bitte.</p>
        </main>
      </div>
    );
  }

  if (!session || !api) {
    return (
      <EnrolScreen
        baseUrl={baseUrl}
        onEnrolled={async (next) => {
          await sessionStore.set(next);
          setSession(next);
        }}
      />
    );
  }

  const back = () => setScreen({ name: "contacts" });

  // Ringing takes over the whole screen: it is an interruption, and leaving
  // the rest of the app reachable underneath invites pressing the wrong thing.
  if (incomingCall && session) {
    return (
      <IncomingCallScreen
        callerName={callerName || "Unbekannt"}
        onAccept={() => {
          setScreen({ name: "call", contactId: incomingCall.from, contactName: callerName || "Anruf", autoJoin: true });
          dismissCall();
        }}
        onDecline={dismissCall}
      />
    );
  }

  return (
    <div className={`${designScope} sn-mobile-shell`}>
      <header className="sn-mobile-header">
        {screen.name === "contacts" ? (
          <h1 className="sn-mobile-title">SeniorNett Chat</h1>
        ) : (
          <>
            <button type="button" className="sn-button sn-button-secondary" onClick={back}>
              Zurück
            </button>
            <h1 className="sn-mobile-title">
              {screen.name === "chat" || screen.name === "call"
                ? screen.contactName
                : screen.name === "pair"
                  ? "Kontakt hinzufügen"
                  : "Gerät"}
            </h1>
          </>
        )}
      </header>

      <main className="sn-mobile-main">
        {screen.name === "contacts" && (
          <ContactsScreen
            api={api}
            guard={guard}
            onOpenChat={(contactId, contactName) => setScreen({ name: "chat", contactId, contactName })}
            onAddContact={() => setScreen({ name: "pair" })}
            onOpenCapabilities={() => setScreen({ name: "capabilities" })}
            onSignOut={signOut}
          />
        )}

        {screen.name === "chat" && (
          <ChatScreen
            api={api}
            guard={guard}
            session={session}
            contactId={screen.contactId}
            refreshSignal={messageTick}
            onCall={() => setScreen({ name: "call", contactId: screen.contactId, contactName: screen.contactName })}
          />
        )}

        {screen.name === "call" && (
          <CallScreen
            api={api}
            contactId={screen.contactId}
            contactName={screen.contactName}
            autoJoin={screen.autoJoin}
            onLeave={() => setScreen({ name: "chat", contactId: screen.contactId, contactName: screen.contactName })}
          />
        )}

        {screen.name === "pair" && <PairScreen api={api} guard={guard} session={session} onDone={back} />}

        {screen.name === "capabilities" && <CapabilitiesScreen />}
      </main>
    </div>
  );
}
