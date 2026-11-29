"use client";

import React from 'react';
import Image from 'next/image';
import { useAppState } from './app-provider';
import { SeniorNetPage } from './ui';
import { ChatMarkdown } from './chat-markdown';
import lottiAvatar from "../../assets/lotti.png";
import styles from "./lotti-live-screen.module.css";

type ChatRole = "user" | "assistant";

type ChatMessage = {
  id: string;
  role: ChatRole;
  text: string;
  source?: string;
};

type UserLocation = {
  latitude: number;
  longitude: number;
  accuracy?: number;
};

type AskLottiAction = (
  message: string,
  history: Array<{ role: ChatRole; text: string }>,
  language?: string,
  runtime?: { location?: UserLocation; image?: { base64: string; mimeType: string } }
) => Promise<{ ok: boolean; text: string; source: string }>;

type LottiLiveScreenProps = {
  askLottiAction: AskLottiAction;
};

export function LottiLiveScreen({ askLottiAction }: LottiLiveScreenProps) {
  const { t, locale } = useAppState();
  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [draft, setDraft] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [location, setLocation] = React.useState<UserLocation | undefined>();
  // A photo the person just took. Held until the next question is sent, so
  // the flow is deliberately "take a picture, then ask about it" rather than
  // a free-form upload control sitting beside the text box.
  const [photo, setPhoto] = React.useState<{ dataUrl: string; mimeType: string } | undefined>();
  const photoInputRef = React.useRef<HTMLInputElement | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!listRef.current) {
      return;
    }

    listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, pending]);

  React.useEffect(() => {
    if (!("geolocation" in navigator)) {
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocation({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
        });
      },
      () => {
        setLocation(undefined);
      },
      {
        enableHighAccuracy: false,
        timeout: 5000,
        maximumAge: 10 * 60 * 1000,
      }
    );
  }, []);

  const submitQuestion = async () => {
    const text = draft.trim();
    // With a photo attached an empty box is fine: "what is this?" is implied.
    if ((!text && !photo) || pending) {
      return;
    }

    const userMessage: ChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      text,
    };

    setMessages((current) => [...current, userMessage]);
    setDraft("");
    setPending(true);

    try {
      const history = messages.map(({ role, text }) => ({ role, text }));
      const result = await askLottiAction(text, history, locale, {
        location,
        image: photo ? { base64: photo.dataUrl, mimeType: photo.mimeType } : undefined,
      });
      setPhoto(undefined);
      setMessages((current) => [
        ...current,
        {
          id: `assistant-${Date.now()}`,
          role: "assistant",
          text: result?.text || t('lotti.fallback.general'),
          source: result?.source || "fallback",
        },
      ]);
    } catch {
      setMessages((current) => [
        ...current,
        {
          id: `assistant-${Date.now()}`,
          role: "assistant",
          text: t('lotti.fallback.general'),
          source: "fallback",
        },
      ]);
    } finally {
      setPending(false);
    }
  };

  return (
    <SeniorNetPage title={t('lotti.title')} subtitle={t('lotti.subtitle')} tone="coral">
      <div className={styles.scope}>
        <div className="lotti-shell">
          <div className="lotti-card">
            <div className="lotti-messages" ref={listRef}>
              {!messages.length && !pending && (
                <div className="lotti-empty-state">
                  <div className="lotti-empty-intro">
                    <Image
                      src={lottiAvatar}
                      alt=""
                      aria-hidden="true"
                      className="lotti-empty-avatar"
                      priority
                    />
                    <p>{t('lotti.empty')}</p>
                  </div>
                </div>
              )}

              {messages.map((message) => (
                <div key={message.id} className={`lotti-message ${message.role}`}>
                  {message.role === 'assistant' ? (
                    <Image
                      src={lottiAvatar}
                      alt=""
                      aria-hidden="true"
                      className="lotti-message-avatar"
                    />
                  ) : null}
                  <div className="lotti-message-text">
                    <ChatMarkdown text={message.text} />
                  </div>
                </div>
              ))}

              {pending && (
                <div className="lotti-message assistant pending">
                  <Image
                    src={lottiAvatar}
                    alt=""
                    aria-hidden="true"
                    className="lotti-message-avatar"
                  />
                  <div className="lotti-message-text">
                    <ChatMarkdown text={t('lotti.pending')} />
                  </div>
                </div>
              )}
            </div>

            <div className="lotti-compose">
              <div className="lotti-compose-row">
                <label className="lotti-label sr-only" htmlFor="lotti-question">
                  {t('lotti.label')}
                </label>
                {photo && (
                  <div className="lotti-photo-preview">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photo.dataUrl} alt="Aufgenommenes Foto" />
                    <button className="btn lotti-photo-remove" onClick={() => setPhoto(undefined)} disabled={pending}>
                      Foto entfernen
                    </button>
                  </div>
                )}
                <textarea
                  id="lotti-question"
                  className="field lotti-input"
                  placeholder={t('lotti.placeholder')}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      submitQuestion();
                    }
                  }}
                  disabled={pending}
                />
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) {
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = () =>
                      setPhoto({ dataUrl: String(reader.result ?? ""), mimeType: file.type || "image/jpeg" });
                    reader.readAsDataURL(file);
                  }}
                />
                <button
                  className="btn lotti-photo"
                  onClick={() => photoInputRef.current?.click()}
                  disabled={pending}
                >
                  {photo ? 'Anderes Foto' : 'Foto machen'}
                </button>
                <button
                  className="btn btn-primary lotti-send"
                  onClick={submitQuestion}
                  disabled={pending || (!draft.trim() && !photo)}
                >
                  {t('lotti.send')}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </SeniorNetPage>
  );
}
