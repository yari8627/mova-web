import type { PushDevice } from "@prisma/client";
import { assertAutomaticRecipient } from "./push-pilot-scope";
import { prisma } from "./prisma";
import { pushConfig } from "./push-server";
import { PushStore, type PushContext } from "./push-store";
import { PushError, validatePushSubscription } from "./push-policy";
import { transportPush, type PushPayload } from "./push-transport";
export async function deliverPush(device: PushDevice, dedupeKey: string, payload: PushPayload, actor?: PushContext, validUntil?: number) {
  assertAutomaticRecipient(device.userId);
  const config = pushConfig();
  if (!config || process.env.NAMI_PUSH_SEND_ENABLED !== "true") throw new PushError(503, "Invio push non abilitato.");
  if (validUntil !== undefined && Date.now() > validUntil) return "outside_window";
  const opened = config.cipher.open(device.ciphertext, device);
  if (opened.expirationTime != null && opened.expirationTime <= Date.now()) {
    await prisma.pushDevice.deleteMany({ where: { id: device.id, userId: device.userId, fingerprint: device.fingerprint, ciphertext: device.ciphertext } });
    return "expired";
  }
  const data = validatePushSubscription(opened);
  const claim = await new PushStore(prisma).claim(device.id, dedupeKey, actor);
  if (!claim) return "already_attempted";
  // Recheck revocation after committing the claim. An HTTP send already started cannot be recalled.
  if (!await prisma.pushDevice.findFirst({ where: { id: device.id, userId: device.userId, fingerprint: device.fingerprint, ciphertext: device.ciphertext, session: { expiresAt: { gt: new Date() } } } })) {
    await prisma.pushDelivery.update({ where: { id: claim.id }, data: { state: "revoked" } }); return "revoked";
  }
  assertAutomaticRecipient(device.userId);
  if (validUntil !== undefined && Date.now() > validUntil) {
    await prisma.pushDelivery.update({ where: { id: claim.id }, data: { state: "outside_window" } }); return "outside_window";
  }
  const state = await transportPush(data, payload, config, undefined, validUntil);
  await prisma.pushDelivery.update({ where: { id: claim.id }, data: { state } });
  if (state === "expired") await prisma.pushDevice.deleteMany({ where: { id: device.id, userId: device.userId, fingerprint: device.fingerprint, ciphertext: device.ciphertext } });
  return state;
}
