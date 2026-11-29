import { Room, RoomEvent, Track, type RemoteTrack, type RemoteTrackPublication } from "livekit-client";
import { useCallback, useEffect, useRef, useState } from "react";

import type { ApiClient } from "@mobile/lib/api-client";

type CallState = "idle" | "connecting" | "live" | "ended" | "failed";

/**
 * A video call with one contact.
 *
 * The server already mints the token and rings the other side over SSE; this
 * is the piece that was missing. Exactly one primary action is on screen at
 * any moment -- start, or hang up -- because a person who is unsure what will
 * happen should never be choosing between two large buttons.
 */
export function CallScreen({
  api,
  contactId,
  contactName,
  autoJoin = false,
  answerRoom,
  onLeave,
}: {
  api: ApiClient;
  contactId: string;
  contactName: string;
  /** True when arriving from an answered call, so it connects on its own. */
  autoJoin?: boolean;
  /** Set when answering: the room that is already ringing. */
  answerRoom?: string;
  onLeave: () => void;
}): React.JSX.Element {
  const [state, setState] = useState<CallState>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [micOn, setMicOn] = useState(true);

  const roomRef = useRef<Room | null>(null);
  const localRef = useRef<HTMLVideoElement | null>(null);
  const remoteRef = useRef<HTMLVideoElement | null>(null);

  const hangUp = useCallback(async () => {
    const joined = roomRef.current;
    await joined?.disconnect();
    roomRef.current = null;
    setState("ended");
    // Ends it for the other side too, so hanging up does not leave them
    // waiting in an empty room.
    const name = answerRoom ?? joined?.name;
    if (name) {
      await api.endCall(name).catch(() => undefined);
    }
  }, [api, answerRoom]);

  useEffect(() => () => void roomRef.current?.disconnect(), []);

  // Answering is the person saying yes. Asking them to press a second button
  // to actually connect would leave the caller listening to silence while the
  // callee looks at a screen that appears to be waiting for them.
  useEffect(() => {
    if (autoJoin) {
      void start();
    }
    // start is intentionally omitted: it changes identity on every render of
    // its dependencies, and rejoining an active call would drop it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoJoin]);

  const start = useCallback(async () => {
    setState("connecting");
    setMessage(null);

    try {
      // Answering joins the call that is ringing; only an outgoing call mints
      // a new one. Minting on answer re-rang the caller and swapped the sides.
      const grant = answerRoom ? await api.answerCall(answerRoom) : await api.callToken(contactId);
      const room = new Room({ adaptiveStream: true, dynacast: true });
      roomRef.current = room;

      room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, _publication: RemoteTrackPublication) => {
        if (track.kind === Track.Kind.Video && remoteRef.current) {
          track.attach(remoteRef.current);
        }
        if (track.kind === Track.Kind.Audio) {
          track.attach();
        }
      });

      room.on(RoomEvent.Disconnected, () => setState("ended"));

      await room.connect(grant.url, grant.token);
      await room.localParticipant.enableCameraAndMicrophone();

      const camera = room.localParticipant.getTrackPublication(Track.Source.Camera);
      if (camera?.track && localRef.current) {
        camera.track.attach(localRef.current);
      }

      setState("live");
    } catch (error) {
      // A call that cannot connect must say so plainly; the usual causes are
      // no camera permission or no network, and both are recoverable.
      setMessage(error instanceof Error ? error.message : "Der Anruf konnte nicht aufgebaut werden.");
      setState("failed");
    }
  }, [api, contactId, answerRoom]);

  const toggleMic = useCallback(async () => {
    const room = roomRef.current;
    if (!room) {
      return;
    }
    const next = !micOn;
    await room.localParticipant.setMicrophoneEnabled(next);
    setMicOn(next);
  }, [micOn]);

  if (state === "ended") {
    return (
      <>
        <p>Das Gespräch ist beendet.</p>
        <button type="button" className="sn-button sn-button-primary" onClick={onLeave}>
          Fertig
        </button>
      </>
    );
  }

  return (
    <>
      <video ref={remoteRef} className="sn-mobile-call-remote" autoPlay playsInline aria-label={`Video von ${contactName}`} />
      <video ref={localRef} className="sn-mobile-call-local" autoPlay playsInline muted aria-label="Ihr eigenes Bild" />

      {state === "idle" && (
        <button type="button" className="sn-button sn-button-primary" onClick={() => void start()}>
          {contactName} anrufen
        </button>
      )}

      {state === "connecting" && <p role="status">Verbindung wird aufgebaut …</p>}

      {state === "live" && (
        <>
          <button type="button" className="sn-button sn-button-danger" onClick={() => void hangUp()}>
            Auflegen
          </button>
          <button type="button" className="sn-button sn-button-secondary" onClick={() => void toggleMic()}>
            {micOn ? "Mikrofon aus" : "Mikrofon ein"}
          </button>
        </>
      )}

      {state === "failed" && (
        <>
          <p className="sn-status sn-status-error" role="alert">
            {message}
          </p>
          <button type="button" className="sn-button sn-button-primary" onClick={() => void start()}>
            Nochmals versuchen
          </button>
        </>
      )}
    </>
  );
}
