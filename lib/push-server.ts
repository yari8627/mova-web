import { createECDH, randomUUID, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import { currentUser } from "./auth";
import { prisma } from "./prisma";
import { PushCipher, pushHash } from "./push-crypto";
import { PushError, pushSubscriptionIdentity, validatePushSubscription } from "./push-policy";
import type { PushContext } from "./push-store";

export const PUSH_COOKIE = "nami_push_device";
export function pushConfig() {
  if (process.env.NAMI_PUSH_ENABLED !== "true") return null;
  try {
    const publicKey = process.env.NAMI_PUSH_VAPID_PUBLIC_KEY || "";
    const privateKey = process.env.NAMI_PUSH_VAPID_PRIVATE_KEY || "";
    const subject = process.env.NAMI_PUSH_VAPID_SUBJECT || "";
    const origin = new URL(process.env.NAMI_PUSH_ORIGIN || "");
    const key = createECDH("prime256v1"); key.setPrivateKey(Buffer.from(privateKey, "base64url"));
    const contact = new URL(subject);
    if (origin.protocol !== "https:" || origin.origin !== process.env.NAMI_PUSH_ORIGIN || !["mailto:", "https:"].includes(contact.protocol) || /localhost|example\.|\.invalid/i.test(subject) || key.getPublicKey().toString("base64url") !== publicKey) return null;
    const cipher = new PushCipher(process.env.NAMI_PUSH_DATA_KEYS, Number(process.env.NAMI_PUSH_DATA_KEY_VERSION));
    return { publicKey, privateKey, subject, origin: origin.origin, cipher };
  } catch { return null; }
}
export async function pushActor(request: Request, write = false): Promise<PushContext> {
  const expected = process.env.NAMI_PUSH_ORIGIN;
  if (write && (!expected || new URL(request.url).origin !== expected || request.headers.get("origin") !== expected || request.headers.get("sec-fetch-site") === "cross-site")) throw new PushError(403, "Origine non autorizzata.");
  const user = await currentUser(); if (!user) throw new PushError(401, "Accesso richiesto.");
  const token = (await cookies()).get("mova_session")?.value;
  const session = token && await prisma.authSession.findFirst({ where: { userId: user.id, tokenHash: pushHash(token), expiresAt: { gt: new Date() } } });
  if (!session) throw new PushError(401, "Sessione scaduta.");
  return { userId: user.id, sessionId: session.id };
}
export async function deviceToken(create = false) {
  const jar = await cookies(), value = jar.get(PUSH_COOKIE)?.value;
  if (value && /^[a-f0-9-]{36}$/.test(value)) return value;
  if (!create) return null;
  const token = randomUUID();
  jar.set(PUSH_COOKIE, token, { httpOnly: true, secure: true, sameSite: "strict", path: "/", maxAge: 30 * 86400 });
  return token;
}
export async function pushBody(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) throw new PushError(415, "JSON richiesto.");
  if (Number(request.headers.get("content-length")) > 8192) throw new PushError(413, "Richiesta troppo grande.");
  const reader = request.body?.getReader(); if (!reader) throw new PushError(400, "Richiesta non valida.");
  const chunks: Uint8Array[] = []; let size = 0;
  for (;;) { const { value, done } = await reader.read(); if (done) break; size += value.byteLength; if (size > 8192) { await reader.cancel(); throw new PushError(413, "Richiesta troppo grande."); } chunks.push(value); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new PushError(400, "Richiesta non valida."); }
}
export function sealedSubscription(value: unknown, userId: string, token: string) {
  const config = pushConfig(); if (!config) throw new PushError(503, "Notifiche non configurate.");
  const data = validatePushSubscription(value), deviceHash = pushHash(token), endpointHash = pushHash(data.endpoint);
  try { const curve = createECDH("prime256v1"); curve.generateKeys(); curve.computeSecret(Buffer.from(data.keys.p256dh, "base64url")); }
  catch { throw new PushError(400, "Chiave dispositivo non valida."); }
  const id = pushHash(`${userId}:${endpointHash}`), keyVersion = config.cipher.version;
  return { id, userId, deviceHash, endpointHash, keyVersion, fingerprint: pushHash(pushSubscriptionIdentity(data)), ciphertext: config.cipher.seal(data, { id, userId, deviceHash, keyVersion }) };
}
export function pushResponse(body: unknown, status = 200) { return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } }); }
export function pushFailure(e: unknown) { return e instanceof PushError ? pushResponse({ error: e.message }, e.status) : pushResponse({ error: "Notifiche temporaneamente non disponibili." }, 503); }
export function authorizePushCron(request: Request) {
  const secret = process.env.CRON_SECRET, header = request.headers.get("authorization") || "";
  if (!secret || secret.length < 32 || Buffer.byteLength(header) !== Buffer.byteLength(`Bearer ${secret}`) || !timingSafeEqual(Buffer.from(header), Buffer.from(`Bearer ${secret}`))) throw new PushError(401, "Accesso non autorizzato.");
}
