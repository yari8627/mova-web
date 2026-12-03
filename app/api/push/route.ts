import { prisma } from "../../../lib/prisma";
import { pushHash } from "../../../lib/push-crypto";
import { PushStore } from "../../../lib/push-store";
import { deviceToken, pushActor, pushBody, pushConfig, pushFailure, pushResponse, sealedSubscription } from "../../../lib/push-server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const actor = await pushActor(request), config = pushConfig(), token = await deviceToken();
    const device = config && token ? await new PushStore(prisma).current(actor, pushHash(token)) : null;
    return pushResponse({ enabled: process.env.NAMI_PUSH_ENABLED === "true", ready: Boolean(config), registered: Boolean(device), publicKey: config?.publicKey || null, canSendTest: Boolean(config && process.env.NAMI_PUSH_SEND_ENABLED === "true") });
  } catch (e) { return pushFailure(e); }
}
export async function POST(request: Request) {
  try { const actor = await pushActor(request, true), body = await pushBody(request), token = await deviceToken(true); await new PushStore(prisma).register(actor, sealedSubscription(body, actor.userId, token!)); return pushResponse({ registered: true }); }
  catch (e) { return pushFailure(e); }
}
export async function DELETE(request: Request) {
  try { const actor = await pushActor(request, true), token = await deviceToken(); if (token) await new PushStore(prisma).revoke(actor, pushHash(token)); return pushResponse({ registered: false }); }
  catch (e) { return pushFailure(e); }
}
