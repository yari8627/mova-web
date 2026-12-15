// Selection covers 15-minute cadence + 15-minute jitter + 5-minute startup slack.
// Dispatch has 10 more minutes; no eligibility limit is a delivery SLA.
export const BOOKING_SELECTION_DELAY_MS = 35 * 60000;
export const BOOKING_DISPATCH_DELAY_MS = 45 * 60000;
export const BOOKING_RUN_GAP_MS = 35 * 60000;
export type BookingWindow = { from: number; through: number };
export type PushScanCheckpoint = BookingWindow & {
  version: 2; scope: string; generation: string; bookingsEnabled: boolean;
  audienceThrough: string | null; lastRunAt: number; complete: boolean; userId: string; item: string;
};
type State = { checkpoint: string; cursorUserId: string; bookingStartedAt: Date | null } | null;
function parse(value: string): PushScanCheckpoint | null {
  try {
    const v = JSON.parse(value);
    if (v.version === 2 && typeof v.scope === "string" && typeof v.generation === "string" && typeof v.bookingsEnabled === "boolean" &&
      (v.audienceThrough === null || typeof v.audienceThrough === "string") && typeof v.complete === "boolean" && typeof v.userId === "string" && typeof v.item === "string" &&
      [v.from,v.through,v.lastRunAt].every(Number.isFinite) && v.from <= v.through && v.through <= v.lastRunAt) return v;
  } catch { /* Missing, legacy or malformed state starts a new epoch. */ }
  return null;
}
export function resumePushScan(state: State, scope: string, generation: string, bookingsEnabled: boolean, now: number) {
  const previous = parse(state?.checkpoint || "");
  const reset = !previous ? "initial" : previous.generation !== generation ? "deployment" : previous.scope !== scope ? "scope" :
    previous.bookingsEnabled !== bookingsEnabled ? "booking_gate" : now < previous.lastRunAt || now - previous.lastRunAt > BOOKING_RUN_GAP_MS ? "interruption" : null;
  let bookingStartedAt = state?.bookingStartedAt ?? null;
  if (bookingsEnabled && (reset || !bookingStartedAt)) bookingStartedAt = new Date(Math.max(now, bookingStartedAt?.getTime() ?? now));
  const cp: PushScanCheckpoint = !reset && previous ? { ...previous, lastRunAt: now } : {
    version: 2, scope, generation, bookingsEnabled, from: now, through: now, audienceThrough: null, lastRunAt: now, complete: false, userId: "", item: "",
  };
  let cursor = reset ? "" : state?.cursorUserId || "";
  if (!reset && cp.complete) {
    cp.from = Math.max(cp.through, bookingStartedAt?.getTime() ?? cp.through);
    cp.through = now; cp.audienceThrough = null; cp.complete = false; cp.userId = ""; cp.item = ""; cursor = "";
  }
  return { cp, cursor, bookingStartedAt, reset };
}
