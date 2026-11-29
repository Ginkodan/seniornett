"use client";

import { Room, RoomEvent, Track, type RemoteTrack } from "livekit-client";
import React from "react";

import type { CallGrant } from "@/lib/chat/calls";

/**
 * A video call on the tablet.
 *
 * Covers the screen while it lasts. One person is being spoken to and there is
 * nothing else to do, so the surrounding app would only be somewhere to get
 * lost. Two controls, both large and both labelled in words rather than icons:
 * the microphone, and hanging up.
 */
type Phase = "connecting" | "live" | "ended" | "failed";

export function CallPanel({
  grant,
  contactName,
  onLeave,
  t,
}: {
  grant: CallGrant;
  contactName: string;
  onLeave: () => void;
  t: (key: string) => string;
}): React.JSX.Element {
  const [phase, setPhase] = React.useState<Phase>("connecting");
  const [message, setMessage] = React.useState<string | null>(null);
  const [micOn, setMicOn] = React.useState(true);

  const roomRef = React.useRef<Room | null>(null);
  const localRef = React.useRef<HTMLVideoElement | null>(null);
  const remoteRef = React.useRef<HTMLVideoElement | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    const room = new Room({ adaptiveStream: true, dynacast: true });
    roomRef.current = room;

    room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
      if (track.kind === Track.Kind.Video && remoteRef.current) {
        track.attach(remoteRef.current);
      }
      if (track.kind === Track.Kind.Audio) {
        track.attach();
      }
    });
    room.on(RoomEvent.Disconnected, () => {
      if (!cancelled) {
        setPhase("ended");
      }
    });

    const join = async (): Promise<void> => {
      try {
        await room.connect(grant.url, grant.token);
        await room.localParticipant.enableCameraAndMicrophone();

        const camera = room.localParticipant.getTrackPublication(Track.Source.Camera);
        if (camera?.track && localRef.current) {
          camera.track.attach(localRef.current);
        }
        if (!cancelled) {
          setPhase("live");
        }
      } catch (error) {
        // Almost always a refused camera or a dropped network, both of which
        // the person can act on -- so say which, rather than showing a spinner
        // that never resolves.
        if (!cancelled) {
          setMessage(error instanceof Error ? error.message : t("socialHub.call.failed"));
          setPhase("failed");
        }
      }
    };

    void join();

    return () => {
      cancelled = true;
      void room.disconnect();
      roomRef.current = null;
    };
  }, [grant, t]);

  const toggleMic = React.useCallback(async () => {
    const room = roomRef.current;
    if (!room) {
      return;
    }
    const next = !micOn;
    await room.localParticipant.setMicrophoneEnabled(next);
    setMicOn(next);
  }, [micOn]);

  return (
    <section className="social-hub-call" aria-label={t("socialHub.call.aria")}>
      <div className="social-hub-call-head">
        <h2>{contactName}</h2>
        <p role="status">
          {phase === "connecting"
            ? t("socialHub.call.connecting")
            : phase === "live"
              ? t("socialHub.call.live")
              : phase === "ended"
                ? t("socialHub.call.ended")
                : message}
        </p>
      </div>

      <div className="social-hub-call-stage">
        <video ref={remoteRef} className="social-hub-call-remote" autoPlay playsInline />
        <video ref={localRef} className="social-hub-call-local" autoPlay playsInline muted />
      </div>

      <div className="social-hub-call-actions">
        <button type="button" className="btn" onClick={() => void toggleMic()} disabled={phase !== "live"}>
          {micOn ? t("socialHub.call.muteOn") : t("socialHub.call.muteOff")}
        </button>
        <button type="button" className="btn social-hub-call-hangup" onClick={onLeave}>
          {t("socialHub.call.hangUp")}
        </button>
      </div>
    </section>
  );
}
