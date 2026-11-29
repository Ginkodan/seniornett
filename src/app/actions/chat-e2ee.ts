"use server";

import { headers } from "next/headers";

import { publishDeviceKey } from "@/lib/chat/device-keys";
import { createPairingInvite, getPairingStatus, type PairingPurpose } from "@/lib/chat/pairing";
import { requireIdentityHeaders } from "@/lib/request-auth";

/**
 * The tablet's half of pairing.
 *
 * On-VPN tablets authenticate by nginx-injected identity headers rather than a
 * bearer token, so they cannot use /api/ext/*. These actions are the second
 * transport onto the same functions: one authorisation implementation, two
 * ways in.
 */

export async function publishTabletDeviceKeyAction(input: { publicKey: string; label?: string }) {
  const identity = requireIdentityHeaders(await headers());
  return publishDeviceKey(identity, { publicKey: input.publicKey, label: input.label ?? "Tablet", platform: "web" });
}

export async function createPairingInviteAction(input: { deviceKeyId: string; purpose?: PairingPurpose; label?: string }) {
  const identity = requireIdentityHeaders(await headers());
  return createPairingInvite(identity, {
    deviceKeyId: input.deviceKeyId,
    purpose: input.purpose ?? "contact",
    label: input.label,
  });
}

export async function getPairingStatusAction(input: { token: string }) {
  const identity = requireIdentityHeaders(await headers());
  return getPairingStatus(identity, input.token);
}
