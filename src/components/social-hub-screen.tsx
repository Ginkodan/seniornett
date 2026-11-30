// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-nocheck
"use client";

import React from "react";
import Link from "next/link";
import { HeartHandshake, LoaderCircle, UsersRound, UserRoundCheck, Wine } from "lucide-react";
import {
  connectSocialHubTablePersonAction,
  getSocialHubBootstrap,
  sendSocialHubTableMessageAction,
  selectSocialHubGroupTopicAction,
  setSocialHubTopicAction,
} from "@/app/actions/social-hub";
import { useAppState } from "./app-provider";
import { useTabletEventStream } from "./event-stream-provider";
import { useEncryptedChat } from "./chat/use-encrypted-chat";
import { CallPanel } from "./call/call-panel";
import { IncomingCall } from "./call/incoming-call";
import { useCalls } from "./call/use-calls";
import { SeniorNetPage } from "./ui";
import {
  ContactButton,
  PersonButton,
  ProfilePanel,
  PrivateConversation,
  TableConversation,
  TopicButton,
} from "./social-hub-screen.parts";
import styles from "./messaging-social.module.css";

const AREAS = {
  CARE: "care",
  FRIENDS: "friends",
  GROUPS: "groups",
  PUBLIC: "public",
};

function getLastIncomingTimestamp(contact, currentUserId) {
  const messages = contact?.messages || [];

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.senderId !== currentUserId) {
      return message.timestamp || "";
    }
  }

  return "";
}

function getDefaultArea(payload) {
  return payload?.caretakers?.length ? AREAS.CARE : AREAS.FRIENDS;
}

function findContactArea(payload, contactId) {
  if (!contactId) {
    return "";
  }

  if (payload?.caretakers?.some((contact) => contact.id === contactId)) {
    return AREAS.CARE;
  }

  if (payload?.friends?.some((contact) => contact.id === contactId)) {
    return AREAS.FRIENDS;
  }

  return "";
}

function getInitialArea(value) {
  if (value === AREAS.GROUPS || value === "tables") {
    return AREAS.GROUPS;
  }

  if (value === AREAS.PUBLIC) {
    return AREAS.PUBLIC;
  }

  return "";
}

export function SocialHubScreen({ initialContactId = "", initialArea = "" }) {
  const { t, localeTag } = useAppState();
  const eventStream = useTabletEventStream();
  const refreshTimerRef = React.useRef(null);
  const privateEndRef = React.useRef(null);
  const tableEndRef = React.useRef(null);
  const initialContactAppliedRef = React.useRef(false);
  const [bootstrap, setBootstrap] = React.useState(null);
  // The signed-in user's id comes from the bootstrap this screen already
  // loads; asking the server again for the same fact was a round trip to
  // learn something it had just been told.
  const encryptedChat = useEncryptedChat(bootstrap?.user?.id, eventStream);
  const calls = useCalls(eventStream);
  const [activeArea, setActiveArea] = React.useState(getInitialArea(initialArea));
  const [selectedGroupTopicId, setSelectedGroupTopicId] = React.useState("");
  const [selectedContactId, setSelectedContactId] = React.useState(initialContactId);
  const [previewTopicId, setPreviewTopicId] = React.useState("");
  const [selectedPersonId, setSelectedPersonId] = React.useState("");
  const [showPrivateProfile, setShowPrivateProfile] = React.useState(false);
  const [showTableProfile, setShowTableProfile] = React.useState(false);
  const [showGroupPeople, setShowGroupPeople] = React.useState(false);
  const [tableSearch, setTableSearch] = React.useState("");
  const [lastReadByContact, setLastReadByContact] = React.useState({});
  const [privateDraft, setPrivateDraft] = React.useState("");
  const [tableDraft, setTableDraft] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [sendingPrivate, setSendingPrivate] = React.useState(false);
  const [sendingTable, setSendingTable] = React.useState(false);
  const [joiningTable, setJoiningTable] = React.useState(false);
  const [connecting, setConnecting] = React.useState(false);
  const [switchingGroupTopic, setSwitchingGroupTopic] = React.useState(false);

  const applyBootstrap = React.useCallback((payload) => {
    setBootstrap(payload);

    setActiveArea((currentArea) => {
      const contactArea = findContactArea(payload, initialContactId);
      return currentArea || contactArea || getDefaultArea(payload);
    });

    setSelectedContactId((currentContactId) => {
      const allContacts = [...(payload.caretakers || []), ...(payload.friends || [])];

      if (
        !initialContactAppliedRef.current &&
        initialContactId &&
        allContacts.some((contact) => contact.id === initialContactId)
      ) {
        initialContactAppliedRef.current = true;
        return initialContactId;
      }

      if (currentContactId && allContacts.some((contact) => contact.id === currentContactId)) {
        return currentContactId;
      }

      return payload.caretakers[0]?.id || payload.friends[0]?.id || "";
    });

    setSelectedPersonId((currentPersonId) => {
      const people = payload.table?.people || [];

      if (currentPersonId && people.some((person) => person.id === currentPersonId)) {
        return currentPersonId;
      }

      return people[0]?.id || "";
    });

    setPreviewTopicId((currentTopicId) => {
      const publicTopics = (payload.table?.topics || []).filter(
        (topic) => !(payload.table?.joinedTopicIds || []).includes(topic.id)
      );

      if (currentTopicId && publicTopics.some((topic) => topic.id === currentTopicId)) {
        return currentTopicId;
      }

      return "";
    });

    setSelectedGroupTopicId((currentTopicId) => {
      const joinedTopicIds = payload.table?.joinedTopicIds || [];

      if (currentTopicId && joinedTopicIds.includes(currentTopicId)) {
        return currentTopicId;
      }

      return "";
    });
  }, [initialContactId]);

  const loadBootstrap = React.useCallback(async (showLoader = false, topicId = "") => {
    if (showLoader) {
      setLoading(true);
    }

    setError("");

    try {
      const payload = await getSocialHubBootstrap(topicId || undefined);
      applyBootstrap(payload);
    } catch {
      setError(t("socialHub.errors.load"));
    } finally {
      if (showLoader) {
        setLoading(false);
      }
    }
  }, [applyBootstrap, t]);

  const topicArgument = activeArea === AREAS.GROUPS ? selectedGroupTopicId : "";

  React.useEffect(() => {
    // Initial data loading belongs in an effect because this is a client screen.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadBootstrap(true, topicArgument);
  }, [activeArea, loadBootstrap, topicArgument]);

  // Reload when the stream reports something the screen would render
  // differently, and once per (re)connect so whatever happened while it was
  // down is picked up. This is what replaced a refetch every three seconds.
  React.useEffect(() => {
    if (eventStream.tick === 0 && eventStream.epoch === 0) {
      return;
    }
    // Loading sets state, which is the whole point of reacting to a remote
    // event: the screen has to show what just arrived.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadBootstrap(false, topicArgument);
    // loadBootstrap and topicArgument are deliberately omitted: this effect is
    // about reacting to the stream, and including them would refetch on every
    // area change on top of the effect above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventStream.tick, eventStream.epoch]);

  // Fallback only. Without a stream this screen is blind, and a message that
  // never arrives is worse than a request every three seconds.
  React.useEffect(() => {
    if (eventStream.connected) {
      return;
    }

    refreshTimerRef.current = window.setInterval(() => {
      loadBootstrap(false, topicArgument);
    }, 3000);

    return () => {
      if (refreshTimerRef.current) {
        window.clearInterval(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
  }, [eventStream.connected, loadBootstrap, topicArgument]);

  const caretakers = bootstrap?.caretakers || [];
  const friends = bootstrap?.friends || [];
  const topics = bootstrap?.table?.topics || [];
  const joinedTopicIds = bootstrap?.table?.joinedTopicIds || [];
  const joinedTopics = topics.filter((topic) => joinedTopicIds.includes(topic.id));
  const publicTopics = topics.filter((topic) => !joinedTopicIds.includes(topic.id));
  const selectedGroupTopic = joinedTopics.find((topic) => topic.id === selectedGroupTopicId) || null;
  const previewTopic = publicTopics.find((topic) => topic.id === previewTopicId) || null;
  const selectedGroupMessages =
    selectedGroupTopic?.id && bootstrap?.table?.currentTopic?.id === selectedGroupTopic.id ? bootstrap?.table?.messages || [] : [];
  const normalizedTableSearch = tableSearch.trim().toLowerCase();
  const visibleTopics = normalizedTableSearch
    ? publicTopics.filter((topic) =>
        `${topic.title} ${topic.subtitle} ${topic.description}`.toLowerCase().includes(normalizedTableSearch)
      )
    : publicTopics;
  const people = bootstrap?.table?.people || [];
  const selectedPerson = people.find((person) => person.id === selectedPersonId) || people[0] || null;
  const privateContacts = activeArea === AREAS.CARE ? caretakers : friends;
  const selectedConversation =
    privateContacts.find((contact) => contact.id === selectedContactId) || privateContacts[0] || null;
  const isTableArea = activeArea === AREAS.GROUPS || activeArea === AREAS.PUBLIC;

  React.useEffect(() => {
    if (!selectedConversation?.id) {
      return;
    }

    const latestIncomingTimestamp = getLastIncomingTimestamp(selectedConversation, bootstrap?.user?.id);

    if (!latestIncomingTimestamp) {
      return;
    }

    // Keep the small "new" marker calm: reading a conversation clears it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLastReadByContact((current) => {
      if (current[selectedConversation.id] === latestIncomingTimestamp) {
        return current;
      }

      return {
        ...current,
        [selectedConversation.id]: latestIncomingTimestamp,
      };
    });
  }, [bootstrap?.user?.id, selectedConversation]);

  React.useEffect(() => {
    if ((activeArea === AREAS.CARE || activeArea === AREAS.FRIENDS) && privateEndRef.current) {
      privateEndRef.current.scrollIntoView({ block: "end" });
    }
    // The decrypted text and pictures arrive after the message list does, and
    // they make the bubbles taller without making the list longer. Scrolling
    // only on the count left the newest message below the fold -- which, in a
    // conversation, reads as the message not having arrived.
  }, [
    activeArea,
    selectedConversation?.id,
    selectedConversation?.messages?.length,
    encryptedChat.texts.size,
    encryptedChat.attachments.size,
  ]);

  React.useEffect(() => {
    if (activeArea === AREAS.GROUPS && tableEndRef.current) {
      tableEndRef.current.scrollIntoView({ block: "end" });
    }
  }, [activeArea, selectedGroupTopic?.id, bootstrap?.table?.messages?.length]);

  function switchArea(nextArea) {
    setActiveArea(nextArea);
    setError("");
    setShowPrivateProfile(false);
    setShowTableProfile(false);
    setShowGroupPeople(false);

    if (nextArea === AREAS.CARE) {
      setSelectedContactId(caretakers[0]?.id || "");
    }

    if (nextArea === AREAS.FRIENDS) {
      setSelectedContactId(friends[0]?.id || "");
    }

    if (nextArea === AREAS.PUBLIC) {
      setPreviewTopicId("");
    }

    if (nextArea === AREAS.GROUPS) {
      setSelectedGroupTopicId("");
    }
  }

  function selectTopic(topicId) {
    if (!topicId) {
      return;
    }

    setError("");
    setPreviewTopicId(topicId);
    setShowTableProfile(false);
    setShowGroupPeople(false);
  }

  async function selectGroupTopic(topicId) {
    if (!topicId || topicId === selectedGroupTopic?.id || switchingGroupTopic) {
      return;
    }

    setError("");
    setSelectedGroupTopicId(topicId);
    setShowTableProfile(false);
    setShowGroupPeople(false);
    setSwitchingGroupTopic(true);

    try {
      const payload = await selectSocialHubGroupTopicAction(topicId);
      setBootstrap(payload);
      setSelectedPersonId(payload.table.people[0]?.id || "");
    } catch {
      setError(t("socialHub.errors.topic"));
    } finally {
      setSwitchingGroupTopic(false);
    }
  }

  async function joinPreviewTopic() {
    if (!previewTopic?.id || joiningTable) {
      return;
    }

    setJoiningTable(true);
    setError("");

    try {
      const payload = await setSocialHubTopicAction(previewTopic.id);
      setBootstrap(payload);
      setSelectedGroupTopicId(payload.table.currentTopic.id);
      setPreviewTopicId("");
      setSelectedPersonId(payload.table.people[0]?.id || "");
      setShowTableProfile(false);
      setShowGroupPeople(false);
      setActiveArea(AREAS.GROUPS);
    } catch {
      setError(t("socialHub.errors.topic"));
    } finally {
      setJoiningTable(false);
    }
  }

  // 1:1 messages are end-to-end encrypted: the server holds only ciphertext,
  // so their text is produced here in the browser and merged onto the
  // conversation the bootstrap returned.
  const conversationForDisplay = React.useMemo(() => {
    if (!selectedConversation) {
      return selectedConversation;
    }

    return {
      ...selectedConversation,
      messages: (selectedConversation.messages || []).map((message) =>
        message.text
          ? message
          : {
              ...message,
              text: encryptedChat.texts.get(message.id) ?? (encryptedChat.ready ? t("socialHub.private.unreadable") : ""),
            },
      ),
    };
  }, [selectedConversation, encryptedChat.texts, encryptedChat.ready, t]);

  async function sendPrivateMessage() {
    const text = privateDraft.trim();

    if (!selectedConversation?.id || !text || sendingPrivate) {
      return;
    }

    setSendingPrivate(true);
    setError("");

    try {
      await encryptedChat.send(selectedConversation.id, text);
      setPrivateDraft("");
      await loadBootstrap(false);
    } catch {
      setError(encryptedChat.enrolled ? t("socialHub.errors.sendPrivate") : t("socialHub.private.notEnrolled"));
    } finally {
      setSendingPrivate(false);
    }
  }

  async function sendTableMessage() {
    const text = tableDraft.trim();

    if (!selectedGroupTopic?.id || !text || sendingTable) {
      return;
    }

    setSendingTable(true);
    setError("");

    try {
      await sendSocialHubTableMessageAction(selectedGroupTopic.id, text);
      setTableDraft("");
      await loadBootstrap(false);
    } catch {
      setError(t("socialHub.errors.sendTable"));
    } finally {
      setSendingTable(false);
    }
  }

  async function openPrivateChat() {
    if (!selectedPerson?.id || connecting) {
      return;
    }

    setConnecting(true);
    setError("");

    try {
      const payload = await connectSocialHubTablePersonAction(selectedPerson.id);
      setBootstrap(payload);
      setActiveArea(selectedPerson.role === "caregiver" ? AREAS.CARE : AREAS.FRIENDS);
      setSelectedContactId(selectedPerson.id);
      setShowTableProfile(false);
      setShowGroupPeople(false);
    } catch {
      setError(t("socialHub.errors.privateChat"));
    } finally {
      setConnecting(false);
    }
  }

  // A call owns the screen while it lasts: the person is talking to somebody
  // and everything else is a way to lose the call by accident.
  if (calls.grant) {
    return (
      <SeniorNetPage title={t("socialHub.title")}>
        <div className={`${styles.scope} social-hub-call-overlay`}>
          <CallPanel
            grant={calls.grant}
            contactName={selectedConversation?.name || t("socialHub.call.aria")}
            onLeave={() => void calls.leave()}
            t={t}
          />
        </div>
      </SeniorNetPage>
    );
  }

  if (calls.ringing) {
    // The bootstrap splits people into caretakers and friends; a caller can be
    // in either, so both are searched rather than guessing which.
    const caller = [...(bootstrap?.caretakers || []), ...(bootstrap?.friends || [])].find(
      (contact) => contact.id === calls.ringing.from,
    );
    return (
      <SeniorNetPage title={t("socialHub.title")}>
        <div className={`${styles.scope} social-hub-call-overlay`}>
          <IncomingCall
            callerName={caller?.name || t("socialHub.call.incoming")}
            onAccept={() => void calls.accept()}
            onDecline={() => void calls.decline()}
            busy={calls.busy}
            t={t}
          />
        </div>
      </SeniorNetPage>
    );
  }

  return (
    <SeniorNetPage
      title={t("socialHub.title")}
      subtitle={t("socialHub.subtitle")}
      tone="teal"
    >
      <div className={`${styles.scope} social-hub-app`}>
        <nav className="social-hub-area-nav" aria-label={t("socialHub.navigation.aria")}>
          <button
            type="button"
            className={`social-hub-area-tab ${activeArea === AREAS.CARE ? "active" : ""}`}
            onClick={() => switchArea(AREAS.CARE)}
          >
            <HeartHandshake size={24} strokeWidth={2.25} />
            {t("socialHub.navigation.care")}
          </button>
          <button
            type="button"
            className={`social-hub-area-tab ${activeArea === AREAS.FRIENDS ? "active" : ""}`}
            onClick={() => switchArea(AREAS.FRIENDS)}
          >
            <UserRoundCheck size={24} strokeWidth={2.25} />
            {t("socialHub.navigation.friends")}
          </button>
          <button
            type="button"
            className={`social-hub-area-tab ${activeArea === AREAS.GROUPS ? "active" : ""}`}
            onClick={() => switchArea(AREAS.GROUPS)}
          >
            <Wine size={24} strokeWidth={2.25} />
            {t("socialHub.navigation.groups")}
          </button>
          <button
            type="button"
            className={`social-hub-area-tab ${activeArea === AREAS.PUBLIC ? "active" : ""}`}
            onClick={() => switchArea(AREAS.PUBLIC)}
          >
            <UsersRound size={24} strokeWidth={2.25} />
            {t("socialHub.navigation.public")}
          </button>
        </nav>

        <div className={`messaging-shell social-hub-shell ${isTableArea ? "tables" : ""}`}>
          <aside className="messaging-sidebar social-hub-sidebar" aria-label={t("socialHub.sidebar.aria")}>
            {loading ? (
              <div className="messaging-placeholder">
                <LoaderCircle className="spin" size={24} strokeWidth={2.25} />
                {t("common.loading")}
              </div>
            ) : null}

            {isTableArea ? (
              <div className="social-hub-sidebar-scroll">
                {activeArea === AREAS.GROUPS ? (
                  <div className="table-chat-sidebar-section">
                    <div className="table-chat-section-title">{t("socialHub.groups.title")}</div>
                    {!joinedTopics.length ? (
                      <div className="messaging-placeholder social-hub-inline-placeholder">
                        {t("socialHub.groups.empty")}
                      </div>
                    ) : null}
                    <div className="table-chat-topic-list">
                      {joinedTopics.map((topic) => (
                        <TopicButton
                          key={topic.id}
                          topic={topic}
                          active={selectedGroupTopic?.id === topic.id}
                          t={t}
                          onSelect={() => selectGroupTopic(topic.id)}
                        />
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="table-chat-sidebar-section">
                    <div className="table-chat-section-title">{t("socialHub.tables.title")}</div>
                    <label className="sr-only" htmlFor="social-hub-table-search">
                      {t("socialHub.tables.searchLabel")}
                    </label>
                    <input
                      id="social-hub-table-search"
                      className="field social-hub-table-search"
                      value={tableSearch}
                      placeholder={t("socialHub.tables.searchPlaceholder")}
                      onChange={(event) => setTableSearch(event.target.value)}
                    />
                    <div className="table-chat-topic-list">
                      {!visibleTopics.length ? (
                        <div className="messaging-placeholder social-hub-inline-placeholder">
                          {t("socialHub.tables.noResults")}
                        </div>
                      ) : null}
                      {visibleTopics.map((topic) => (
                        <TopicButton
                          key={topic.id}
                          topic={topic}
                          active={previewTopic?.id === topic.id}
                          t={t}
                          onSelect={() => selectTopic(topic.id)}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="messaging-contact-list">
                {!loading && !privateContacts.length ? (
                  <div className="messaging-placeholder social-hub-inline-placeholder">
                    {activeArea === AREAS.CARE ? t("socialHub.care.empty") : t("socialHub.friends.empty")}
                  </div>
                ) : null}

                {privateContacts.map((contact) => {
                  const incomingTimestamp = getLastIncomingTimestamp(contact, bootstrap?.user?.id);
                  const hasUnread = Boolean(
                    incomingTimestamp &&
                      incomingTimestamp !== lastReadByContact[contact.id] &&
                      selectedConversation?.id !== contact.id
                  );

                  return (
                    <ContactButton
                      key={contact.id}
                      contact={contact}
                      active={selectedConversation?.id === contact.id}
                      hasUnread={hasUnread}
                      t={t}
                      onSelect={() => {
                        setSelectedContactId(contact.id);
                        setShowPrivateProfile(false);
                      }}
                    />
                  );
                })}

                <Link className="btn social-hub-add-person" href="/kontakt-hinzufuegen">
                  {t("socialHub.addPerson")}
                </Link>
              </div>
            )}
          </aside>

          {activeArea === AREAS.GROUPS ? (
            <>
              <TableConversation
                topic={selectedGroupTopic}
                joined={Boolean(selectedGroupTopic)}
                messages={selectedGroupMessages}
                draft={tableDraft}
                error={error}
                sending={sendingTable || switchingGroupTopic}
                joining={false}
                canJoin={false}
                timelineEndRef={tableEndRef}
                onDraftChange={setTableDraft}
                onSend={sendTableMessage}
                onJoin={() => {}}
                onAuthorSelect={(personId) => {
                  setSelectedPersonId(personId);
                  setShowTableProfile(true);
                }}
                onPeopleOpen={() => setShowGroupPeople(true)}
                peopleCount={selectedGroupTopic?.peopleCount ?? 0}
                showPeopleButton={Boolean(selectedGroupTopic)}
                t={t}
                localeTag={localeTag}
                currentUserId={bootstrap?.user?.id}
              />

              {showGroupPeople ? (
                <div className="social-hub-profile-backdrop" onClick={() => setShowGroupPeople(false)}>
                  <aside
                    className="social-hub-profile-panel"
                    aria-label={t("socialHub.people.title")}
                    onClick={(event) => event.stopPropagation()}
                  >
                    <div className="table-chat-profile-overlay-label">{t("socialHub.people.title")}</div>
                    {!people.length ? (
                      <div className="messaging-placeholder social-hub-inline-placeholder">{t("socialHub.people.empty")}</div>
                    ) : null}
                    <div className="social-hub-person-list">
                      {people.map((person) => (
                        <PersonButton
                          key={person.id}
                          person={person}
                          active={selectedPerson?.id === person.id}
                          t={t}
                          onSelect={() => {
                            setSelectedPersonId(person.id);
                            setShowGroupPeople(false);
                            setShowTableProfile(true);
                          }}
                        />
                      ))}
                    </div>
                    <button type="button" className="btn social-hub-profile-close" onClick={() => setShowGroupPeople(false)}>
                      {t("common.close")}
                    </button>
                  </aside>
                </div>
              ) : null}

              {showTableProfile ? (
                <div className="social-hub-profile-backdrop" onClick={() => setShowTableProfile(false)}>
                  <aside
                    className="social-hub-profile-panel"
                    aria-label={t("socialHub.profile.title")}
                    onClick={(event) => event.stopPropagation()}
                  >
                    <div className="table-chat-profile-overlay-label">{t("socialHub.profile.title")}</div>
                    <ProfilePanel
                      person={selectedPerson}
                      t={t}
                      onPrivateChat={openPrivateChat}
                      busy={connecting}
                      onClose={() => setShowTableProfile(false)}
                    />
                  </aside>
                </div>
              ) : null}
            </>
          ) : activeArea === AREAS.PUBLIC ? (
            <TableConversation
              topic={previewTopic}
              joined={false}
              messages={[]}
              draft={tableDraft}
              error={error}
              sending={sendingTable}
              joining={joiningTable}
              canJoin={Boolean(previewTopic)}
              timelineEndRef={tableEndRef}
              onDraftChange={setTableDraft}
              onSend={sendTableMessage}
              onJoin={joinPreviewTopic}
              onAuthorSelect={() => {}}
              onPeopleOpen={() => {}}
              t={t}
              localeTag={localeTag}
              currentUserId={bootstrap?.user?.id}
            />
          ) : (
            <PrivateConversation
              contact={conversationForDisplay}
              area={activeArea}
              draft={privateDraft}
              error={error || calls.error}
              sending={sendingPrivate}
              timelineEndRef={privateEndRef}
              showProfile={showPrivateProfile}
              onToggleProfile={() => setShowPrivateProfile((current) => !current)}
              onDraftChange={setPrivateDraft}
              onSend={sendPrivateMessage}
              onStartCall={() => void calls.start(selectedConversation.id)}
              callBusy={calls.busy}
              attachments={encryptedChat.attachments}
              onOpenAttachment={encryptedChat.openAttachment}
              t={t}
              localeTag={localeTag}
            />
          )}
        </div>
      </div>
    </SeniorNetPage>
  );
}
