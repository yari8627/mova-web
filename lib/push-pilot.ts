import { createECDH, randomUUID } from "crypto";
import * as webpush from "web-push";
import { PushError, type PushSubscriptionData } from "./push-pilot-policy";

export const PILOT_ORIGIN = "https://mova-web-flax.vercel.app";
export function pilotPushSuspended() {
  return process.env.NAMI_PUSH_KILL_SWITCH === "true";
}
export function pilotConfig() {
  try {
    const pilot = process.env.NAMI_PUSH_PILOT_USER_ID;
    const publicKey = process.env.NAMI_PUSH_VAPID_PUBLIC_KEY || "";
    const privateKey = process.env.NAMI_PUSH_VAPID_PRIVATE_KEY || "";
    const subject = process.env.NAMI_PUSH_VAPID_SUBJECT || "";
    const key = createECDH("prime256v1"); key.setPrivateKey(Buffer.from(privateKey,"base64url"));
    const contact = new URL(subject);
    if (!pilot || key.getPublicKey().toString("base64url") !== publicKey ||
      !["mailto:","https:"].includes(contact.protocol) || /localhost|example\.|\.invalid/i.test(subject)) return null;
    return { pilot, publicKey, privateKey, subject };
  } catch { return null; }
}
// One pilot only. Never store endpoints/keys here. Cold starts invalidate tickets.
let slot: { user: string; ticket: string; expires: number; used: boolean; blockedUntil: number } | undefined;
export function issuePilotTicket(user: string, now = Date.now()) {
  if (slot?.user === user && now < slot.blockedUntil) throw new PushError(429,"Attendi un minuto prima di riprovare.");
  if (slot && slot.user === user && !slot.used && now < slot.expires) return slot.ticket;
  slot = { user, ticket: randomUUID(), expires: now+60000, used:false, blockedUntil:0 };
  return slot.ticket;
}
export function consumePilotTicket(user: string, ticket: unknown, now = Date.now()) {
  if (!slot || slot.user !== user || slot.ticket !== ticket || slot.used || now >= slot.expires) throw new PushError(409,"Prova scaduta o già utilizzata. Riapri le impostazioni e riprova.");
  slot.used=true; slot.blockedUntil=now+60000;
}
export function validatePilotCurve(subscription: PushSubscriptionData) {
  try { const curve=createECDH("prime256v1");curve.generateKeys();curve.computeSecret(Buffer.from(subscription.keys.p256dh,"base64url")); }
  catch { throw new PushError(400,"Chiave del dispositivo non valida."); }
}
// Apple documents these Web Push reasons. Never emit arbitrary response text.
export function safeApplePushReason(body: unknown): string | null {
  if (typeof body !== "string" || body.length > 4096) return null;
  try {
    const reason = JSON.parse(body)?.reason;
    return typeof reason === "string" && ["BadTtl", "BadUrgency", "BadWebPushRequest", "BadWebPushTopic", "VapidPkHashMismatch", "IdleTimeout", "BadAuthorizationHeader", "BadJwtToken", "BadVapidPublicKey", "BadPath", "MethodNotAllowed", "PayloadTooLarge", "TooManyRequests", "InternalServerError", "ServiceUnavailable", "Shutdown"].includes(reason) ? reason : null;
  } catch { return null; }
}
export async function sendPilot(subscription: PushSubscriptionData, config: NonNullable<ReturnType<typeof pilotConfig>>, send=webpush.sendNotification) {
  // Re-read after the route delay, including callers holding an older config.
  if (pilotPushSuspended()) return "suspended";
  const started = Date.now();
  const report = (outcome: "accepted" | "rejected" | "timeout" | "unknown", category: string, httpStatus: number | null, appleReason: string | null = null) => {
    console.info("NAMI push pilot delivery", { outcome, category, httpStatus, appleReason, durationMs: Math.max(0, Date.now() - started) });
  };
  try {
    const response=await send(subscription,JSON.stringify({title:"NAMI Travel",body:"Ciao da NAMI! 🎈",url:"/",tag:"nami-iphone-pilot"}),{
      vapidDetails:{publicKey:config.publicKey,privateKey:config.privateKey,subject:config.subject},TTL:300,urgency:"high",timeout:5000,
    });
    const status = response.statusCode;
    report(status >= 200 && status < 300 ? "accepted" : "rejected", "http", status);
    return status>=200&&status<300?"accepted":"failed";
  } catch(error) {
    const detail = error && typeof error === "object" ? error as { statusCode?: unknown; code?: unknown; message?: unknown; body?: unknown } : {};
    const code = typeof detail.statusCode === "number" && Number.isInteger(detail.statusCode) && detail.statusCode >= 100 && detail.statusCode <= 599 ? detail.statusCode : null;
    const timeout = detail.code === "ETIMEDOUT" || detail.code === "ESOCKETTIMEDOUT" || detail.message === "Socket timeout";
    const network = ["ECONNRESET", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EPIPE", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE"].includes(String(detail.code));
    report(code !== null ? "rejected" : timeout ? "timeout" : "unknown", code !== null ? "http" : timeout ? "timeout" : network ? "network" : "unclassified", code, code !== null && new URL(subscription.endpoint).hostname === "web.push.apple.com" ? safeApplePushReason(detail.body) : null);
    return code===404||code===410?"subscription_expired":code===401||code===403?"vapid_error":code===429?"rate_limited":"uncertain";
  }
}
export async function pilotBody(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) throw new PushError(415,"JSON richiesto.");
  const reader=request.body?.getReader();if(!reader)throw new PushError(400,"Richiesta vuota.");
  const chunks:Uint8Array[]=[];let size=0;
  for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();throw new PushError(413,"Richiesta troppo grande.");}chunks.push(value);}
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new PushError(400,"Richiesta non valida."); }
}
