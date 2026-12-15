import { PushError } from "./push-policy";
import { pushHash } from "./push-crypto";

// Keep the deployed pilot gates and error contract intact.
export function automaticPilotId() {
  const id = process.env.NAMI_PUSH_PILOT_USER_ID;
  if (process.env.NAMI_PUSH_AUTOMATIC_PILOT_ENABLED !== "true" || !id || !/^[A-Za-z0-9_-]{1,128}$/.test(id))
    throw new PushError(503, "Collaudo automatico pilota non abilitato.");
  return id;
}
export function assertAutomaticPilot(userId: string) {
  if (userId !== automaticPilotId()) throw new PushError(403, "Destinatario non autorizzato al collaudo.");
}
export type AutomaticScope = { mode: "pilot" | "general"; pilot?: string; percent: number; key: string };
export function automaticScope(): AutomaticScope {
  if (process.env.NAMI_PUSH_KILL_SWITCH === "true") throw new PushError(503, "Promemoria sospesi.");
  const mode = process.env.NAMI_PUSH_AUTOMATIC_MODE || "pilot";
  if (mode === "pilot") {
    const pilot = automaticPilotId();
    return { mode, pilot, percent: 100, key: `pilot:${pilot}` };
  }
  const raw = process.env.NAMI_PUSH_GENERAL_ROLLOUT_PERCENT || "0";
  if (mode !== "general" || process.env.NAMI_PUSH_GENERAL_ENABLED !== "true" || !/^(?:[1-9]|[1-9][0-9]|100)$/.test(raw))
    throw new PushError(503, "Promemoria generali non abilitati.");
  return { mode, percent: Number(raw), key: `general:${raw}` };
}
export function inAutomaticScope(userId: string, scope: AutomaticScope) {
  return scope.mode === "pilot" ? userId === scope.pilot : parseInt(pushHash(`nami-rollout:${userId}`).slice(0,8),16) % 100 < scope.percent;
}
export function assertAutomaticRecipient(userId: string, expectedScope?: string) {
  const scope = automaticScope();
  if ((expectedScope && scope.key !== expectedScope) || !inAutomaticScope(userId, scope))
    throw new PushError(403, "Destinatario non autorizzato ai promemoria.");
}
