import { PushError } from "./push-policy";
// No global fallback: a future general release requires a separate source change.
export function automaticPilotId() {
  const id = process.env.NAMI_PUSH_PILOT_USER_ID;
  if (process.env.NAMI_PUSH_AUTOMATIC_PILOT_ENABLED !== "true" || !id || !/^[A-Za-z0-9_-]{1,128}$/.test(id))
    throw new PushError(503, "Collaudo automatico pilota non abilitato.");
  return id;
}
export function assertAutomaticPilot(userId: string) {
  if (userId !== automaticPilotId()) throw new PushError(403, "Destinatario non autorizzato al collaudo.");
}
