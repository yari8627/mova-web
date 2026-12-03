// Pure Web Push validation and browser capability rules.
export type PushSubscriptionData = { endpoint: string; expirationTime?: number | null; keys: { p256dh: string; auth: string } };
export function pushSubscriptionIdentity(value: { endpoint?: string; keys?: Record<string, string> }) {
  return JSON.stringify([value.endpoint, value.keys?.p256dh, value.keys?.auth]);
}
export class PushError extends Error {
  constructor(public status: number, message: string, public retryAfter?: number) { super(message); }
}
export function validatePushSubscription(value: unknown): PushSubscriptionData {
  const v = value as PushSubscriptionData;
  if (!v || typeof v !== "object" || Object.keys(v).some(k => !["endpoint", "expirationTime", "keys"].includes(k))) throw new PushError(400, "Sottoscrizione non valida.");
  let url: URL;
  try { url = new URL(v.endpoint); } catch { throw new PushError(400, "Endpoint non valido."); }
  // Exact HTTPS providers: never send HTTP requests to user-supplied arbitrary hosts.
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash ||
      !["fcm.googleapis.com", "web.push.apple.com", "updates.push.services.mozilla.com"].includes(url.hostname) || url.pathname === "/" || v.endpoint.length > 2048) throw new PushError(400, "Servizio push non supportato.");
  if (!v.keys || typeof v.keys !== "object" || Object.keys(v.keys).some(k => !["p256dh", "auth"].includes(k)) || typeof v.keys.p256dh !== "string" || typeof v.keys.auth !== "string" ||
      !/^[A-Za-z0-9_-]{87}=?$/.test(v.keys.p256dh) || !/^[A-Za-z0-9_-]{22}={0,2}$/.test(v.keys.auth)) throw new PushError(400, "Chiavi di sottoscrizione non valide.");
  if (v.expirationTime != null && (!Number.isFinite(v.expirationTime) || v.expirationTime <= Date.now())) throw new PushError(400, "Sottoscrizione scaduta.");
  return { endpoint: v.endpoint, expirationTime: v.expirationTime ?? null, keys: { p256dh: v.keys.p256dh, auth: v.keys.auth } };
}
export function browserPushState(input: { secure: boolean; serviceWorker: boolean; push: boolean; notifications: boolean; ios: boolean; standalone: boolean; permission: string }) {
  if (input.ios && !input.standalone) return "install";
  if (!input.secure || !input.serviceWorker || !input.push || !input.notifications) return "unsupported";
  return input.permission === "denied" ? "denied" : input.permission === "granted" ? "granted" : "prompt";
}
