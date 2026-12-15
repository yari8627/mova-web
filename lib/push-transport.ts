import * as webpush from "web-push";
import type { PushSubscriptionData } from "./push-policy";
export type PushPayload = { title: string; body: string; url: string; tag: string };
export const TEST_PUSH = { title: "NAMI Travel", body: "Le notifiche funzionano! 🎈 Ora NAMI può accompagnarti anche fuori dall'app.", url: "/settings/profile" };
export async function transportPush(subscription: PushSubscriptionData, payload: PushPayload, vapid: { publicKey: string; privateKey: string; subject: string }, send = webpush.sendNotification, validUntil?: number) {
  // Only an explicit provider rejection (429) is safe to retry. Network/5xx may
  // have been accepted: preserve at-most-once attempt semantics for uncertain outcomes.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (validUntil !== undefined && Date.now() > validUntil) return "outside_window";
    try {
      const result = await send(subscription, JSON.stringify(payload), { vapidDetails: vapid, TTL: 300, urgency: "normal", timeout: 5000 });
      return result.statusCode >= 200 && result.statusCode < 300 ? "accepted" : "failed";
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) return "expired";
      if (status === 429 && attempt === 0 && (e as { headers?: Record<string, string> }).headers?.["retry-after"] === "0") continue;
      return status === 401 || status === 403 ? "vapid_error" : status === 429 ? "rate_limited" : status && status < 500 ? "failed" : "uncertain";
    }
  }
  return "failed";
}
