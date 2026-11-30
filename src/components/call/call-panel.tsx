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
/**
 * `live` means the other person is here, not that we managed to join.
 *
 * It used to be set the moment our own connect() resolved -- about a second
 * after the tap -- so the screen said "Sie sind verbunden" over a black
 * rectangle with nobody in the room, and kept saying it. Somebody then talks
 * into the silence and concludes the tablet or the other person let them down.
 */
type Phase = "connecting" | "calling" | "live" | "ended" | "failed";

export function CallPanel({
  grant,
  contactName,
  onLeave,
  t,
}: {
  grant: CallGrant;
  contactName: string;
  onLeave: () => void;
  t: (key: string, values?: Record<string, string | number>) => string;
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
    const syncParticipants = () => {
      if (cancelled) {
        return;
      }
      setPhase(room.remoteParticipants.size > 0 ? "live" : "calling");
    };

    room.on(RoomEvent.ParticipantConnected, syncParticipants);
    room.on(RoomEvent.ParticipantDisconnected, syncParticipants);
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
        // Joined. Whether anyone else is here is a separate question, and the
        // participant events above are what answer it.
        syncParticipants();
      } catch (error) {
        if (!cancelled) {
          // The library's own message is English and technical ("Not
          // supported" for a missing camera), and this is the most loaded
          // screen in the product. Say it in the app's voice, and say what is
          // still possible.
          const blocked = error instanceof Error && /permission|denied|notallowed|not supported|notfound/i.test(error.message);
          setMessage(t(blocked ? "socialHub.call.cameraBlocked" : "socialHub.call.failed"));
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
            : phase === "calling"
              ? t("socialHub.call.calling", { name: contactName })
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
        <button
          type="button"
          className="btn social-hub-call-mute"
          onClick={() => void toggleMic()}
          disabled={phase !== "live" && phase !== "calling"}
        >
          {micOn ? t("socialHub.call.muteOn") : t("socialHub.call.muteOff")}
        </button>
        <button type="button" className="btn sn-button-danger social-hub-call-hangup" onClick={onLeave}>
          {t("socialHub.call.hangUp")}
        </button>
      </div>
    </section>
  );
}
