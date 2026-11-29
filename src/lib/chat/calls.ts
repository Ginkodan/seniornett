import { isAllowedContact } from "@/lib/chat-core";
import { ensureE2eeSchema } from "@/lib/chat/e2ee-schema";
import { getPool } from "@/lib/db";
import { directCallRoom, mintLiveKitToken } from "@/lib/livekit";
import type { RequestIdentity } from "@/lib/request-auth";

/**
 * Placing, ringing and answering a 1:1 video call.
 *
 * Written once here because the two clients reach it by different transports
 * -- the phone over the bearer API, the tablet over server actions -- and the
 * check that decides whether a call may happen at all must not exist twice.
 *
 * A call is only ever between approved contacts. The LiveKit token is minted
 * per participant and is the only thing the media server accepts, so an
 * unauthorised caller cannot join a room by guessing its name.
 */
export class CallError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CallError";
  }
}

/** How long a call keeps ringing before it is treated as missed. */
const RING_SECONDS = 45;

export type CallGrant = { token: string; url: string; room: string };

/** The states a ring moves through, as both devices see them. */
export type CallState = "ringing" | "answered" | "ended";

/**
 * Announces a transition to everyone involved.
 *
 * Every change is announced, not just the first. Announcing only the ring left
 * a phone ringing after the caller had hung up, after the callee declined on
 * another device, and after the call was answered elsewhere, because nothing
 * ever told it otherwise.
 *
 * The caller's name rides along so the callee can show who is calling without
 * fetching their whole contact list while the phone is ringing.
 */
async function announce(event: {
  state: CallState;
  room: string;
  from: string;
  to: string;
  url: string;
  fromName: string;
}): Promise<void> {
  await getPool().query("SELECT pg_notify('chat_events', $1)", [JSON.stringify({ scope: "call", ...event })]);
}

async function displayName(userId: string): Promise<string> {
  const { rows } = await getPool().query<{ display_name: string }>(
    `SELECT display_name FROM users WHERE user_id = $1`,
    [userId],
  );
  return rows[0]?.display_name ?? "";
}

export type RingingCall = { room: string; from: string; url: string };

/**
 * Starts a call and rings the other person.
 *
 * The invite is stored as well as announced: the tablet has no event stream,
 * and a notification nobody was listening for is simply lost.
 */
export async function startCall(identity: RequestIdentity, withUserId: string): Promise<CallGrant> {
  await ensureE2eeSchema();

  if (!(await isAllowedContact(identity.userId, withUserId))) {
    throw new CallError("Diese Person ist nicht für Anrufe freigegeben.");
  }

  const room = directCallRoom(identity.userId, withUserId);
  const { token, url } = mintLiveKitToken({ identity: identity.userId, name: identity.userId, room });

  await getPool().query(
    `INSERT INTO chat_call_invites (room, from_user_id, to_user_id, url, state, created_at)
     VALUES ($1, $2, $3, $4, 'ringing', now())
     ON CONFLICT (room) DO UPDATE
       SET from_user_id = EXCLUDED.from_user_id,
           to_user_id = EXCLUDED.to_user_id,
           url = EXCLUDED.url,
           state = 'ringing',
           created_at = now()`,
    [room, identity.userId, withUserId, url],
  );

  // Ring the callee on their live stream too, so a phone rings at once rather
  // than on its next poll.
  await announce({
    state: "ringing",
    room,
    from: identity.userId,
    to: withUserId,
    url,
    fromName: await displayName(identity.userId),
  });

  return { token, url, room };
}

/** The call currently ringing for this person, if any. */
export async function ringingCallFor(identity: RequestIdentity): Promise<RingingCall | null> {
  await ensureE2eeSchema();

  const { rows } = await getPool().query<{ room: string; from_user_id: string; url: string }>(
    `SELECT room, from_user_id, url
     FROM chat_call_invites
     WHERE to_user_id = $1
       AND state = 'ringing'
       AND created_at > now() - ($2 || ' seconds')::interval
     ORDER BY created_at DESC
     LIMIT 1`,
    [identity.userId, String(RING_SECONDS)],
  );

  const row = rows[0];
  return row ? { room: row.room, from: row.from_user_id, url: row.url } : null;
}

/**
 * Answers a ringing call, returning this person's own token for the room.
 *
 * The room name is not trusted from the caller: only a call that is actually
 * ringing for this person can be answered, so a token cannot be obtained for
 * an arbitrary room by naming it.
 */
export async function answerCall(identity: RequestIdentity, room: string): Promise<CallGrant> {
  await ensureE2eeSchema();

  const { rows } = await getPool().query<{ url: string; from_user_id: string }>(
    `UPDATE chat_call_invites
     SET state = 'answered'
     WHERE room = $1
       AND to_user_id = $2
       AND state = 'ringing'
       AND created_at > now() - ($3 || ' seconds')::interval
     RETURNING url, from_user_id`,
    [room, identity.userId, String(RING_SECONDS)],
  );

  const invite = rows[0];
  if (!invite) {
    throw new CallError("Dieser Anruf ist nicht mehr aktiv.");
  }

  const { token, url } = mintLiveKitToken({ identity: identity.userId, name: identity.userId, room });

  // Tells this person's other devices to stop ringing, and the caller that
  // somebody picked up.
  await announce({
    state: "answered",
    room,
    from: invite.from_user_id,
    to: identity.userId,
    url: url || invite.url,
    fromName: await displayName(invite.from_user_id),
  });

  return { token, url: url || invite.url, room };
}

/** Declines or ends a call, so it stops ringing on every device at once. */
export async function endCall(identity: RequestIdentity, room: string): Promise<void> {
  await ensureE2eeSchema();

  const { rows } = await getPool().query<{ from_user_id: string; to_user_id: string; url: string }>(
    `UPDATE chat_call_invites
     SET state = 'ended'
     WHERE room = $1 AND (to_user_id = $2 OR from_user_id = $2) AND state <> 'ended'
     RETURNING from_user_id, to_user_id, url`,
    [room, identity.userId],
  );

  const invite = rows[0];
  if (invite) {
    await announce({
      state: "ended",
      room,
      from: invite.from_user_id,
      to: invite.to_user_id,
      url: invite.url,
      fromName: "",
    });
  }
}
