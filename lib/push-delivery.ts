import type { PushDevice } from "@prisma/client";
import { assertAutomaticPilot } from "./push-pilot-scope";
import { prisma } from "./prisma";
import { pushConfig } from "./push-server";
import { PushStore, type PushContext } from "./push-store";
import { PushError } from "./push-policy";
import { transportPush, type PushPayload } from "./push-transport";
export async function deliverPush(device: PushDevice, dedupeKey: string, payload: PushPayload, actor?: PushContext) {
  assertAutomaticPilot(device.userId);
  const config = pushConfig();
  if (!config || process.env.NAMI_PUSH_SEND_ENABLED !== "true") throw new PushError(503, "Invio push non abilitato.");
  const data = config.cipher.open(device.ciphertext, device);
  const claim = await new PushStore(prisma).claim(device.id, dedupeKey, actor);
  if (!claim) return "already_attempted";
  // Recheck revocation after committing the claim. An HTTP send already started cannot be recalled.
  if (!await prisma.pushDevice.findFirst({ where: { id: device.id, userId: device.userId, fingerprint: device.fingerprint, session: { expiresAt: { gt: new Date() } } } })) {
    await prisma.pushDelivery.update({ where: { id: claim.id }, data: { state: "revoked" } }); return "revoked";
  }
  assertAutomaticPilot(device.userId);
  const state = await transportPush(data, payload, config);
  await prisma.pushDelivery.update({ where: { id: claim.id }, data: { state } });
  if (state === "expired") await prisma.pushDevice.deleteMany({ where: { id: device.id, userId: device.userId, fingerprint: device.fingerprint } });
  return state;
}
