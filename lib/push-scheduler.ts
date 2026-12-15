import { prisma } from "./prisma";
import { pushConfig } from "./push-server";
import { deliverPush } from "./push-delivery";
import { duePushReminders } from "./push-reminders";
import { automaticScope, assertAutomaticRecipient, inAutomaticScope } from "./push-pilot-scope";
import { PushError } from "./push-policy";
import { pushAudiencePage, pushAudienceEnd } from "./push-audience";
import { resumePushScan, BOOKING_DISPATCH_DELAY_MS } from "./push-window";

const JOB_ID = "reminders-pilot-v1";
const ATTEMPT_LIMIT = 500, PAGE_LIMIT = 10, SEND_CONCURRENCY = 4;
export async function runPushScheduler(now = new Date(), dryRun = false) {
  const scope = automaticScope();
  if (!pushConfig() || (!dryRun && process.env.NAMI_PUSH_SEND_ENABLED !== "true")) throw new PushError(503, "Invio push non abilitato.");
  const bookingsEnabled = process.env.NAMI_PUSH_BOOKING_REMINDERS_ENABLED === "true";
  const generation = process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_URL || (process.env.NODE_ENV === "production" ? "" : "local-v2");
  if (bookingsEnabled && !generation) throw new PushError(503, "Identità del rilascio promemoria non disponibile.");
  const leaseUntil = new Date(now.getTime() + 5 * 60000), deadline = Date.now() + 40000;
  if (!dryRun) {
    await prisma.pushJobState.upsert({ where: { id: JOB_ID }, create: { id: JOB_ID, leaseUntil: new Date(0) }, update: {} });
    const locked = await prisma.pushJobState.updateMany({ where: { id: JOB_ID, leaseUntil: { lt: now } }, data: { leaseUntil } });
    if (!locked.count) return { busy: true, attempted: 0 };
  }
  let attempted = 0, scanned = 0, skipped = 0, failed = 0, eligible = 0, limited = false, pages = 0, checkpointFailed = false;
  const pending: Promise<void>[] = [];
  const exhausted = () => attempted >= ATTEMPT_LIMIT || Date.now() >= deadline;
  try {
    const state = await prisma.pushJobState.findUnique({ where: { id: JOB_ID } });
    let { cp, cursor, bookingStartedAt, reset } = resumePushScan(state, scope.key, generation, bookingsEnabled, now.getTime());
    let committed = { cp: { ...cp }, cursor };
    async function fence() {
      if (dryRun) return;
      try {
        // Never persist progress beyond an unsettled send. A crash replays the
        // uncommitted suffix, where the existing unique delivery claim wins.
        const saved = await prisma.pushJobState.updateMany({ where: { id: JOB_ID, leaseUntil }, data: { cursorUserId: committed.cursor, checkpoint: JSON.stringify(committed.cp), bookingStartedAt } });
        if (!saved.count) throw new PushError(503, "Lease promemoria non disponibile.");
      } catch (e) { checkpointFailed = true; throw e; }
    }
    async function commit() {
      if (pending.length) throw new Error("Unsettled push checkpoint");
      committed = { cp: { ...cp }, cursor }; await fence();
    }
    async function drain() {
      await Promise.all(pending.splice(0));
      await commit();
    }
    await commit();
    pageLoop: while (!cp.complete && !exhausted() && pages < PAGE_LIMIT) {
      if (automaticScope().key !== scope.key) throw new PushError(503, "Modalità promemoria modificata.");
      if (cp.audienceThrough === null) { cp.audienceThrough = await pushAudienceEnd(scope); await commit(); }
      const page = await pushAudiencePage(scope, cursor, new Date(), cp.audienceThrough); pages++;
      const byId = new Map(page.users.map(u=>[u.id,u]));
      // Same cleanup scope/retention, two statements per page instead of per
      // user. Fall back to isolated cleanup if a batch statement fails.
      let cleaned = dryRun;
      if (!dryRun) {
        const users = page.users.filter(u=>inAutomaticScope(u.id,scope));
        try {
          await prisma.pushDevice.deleteMany({ where: { userId: { in: users.map(u=>u.id) }, session: { expiresAt: { lte: new Date() } } } });
          await prisma.pushDelivery.deleteMany({ where: { deviceId: { in: users.flatMap(u=>u.pushDevices.filter(d=>d.userId===u.id).map(d=>d.id)) }, createdAt: { lt: new Date(now.getTime()-90*86400000) } } });
          cleaned = true;
        } catch { /* Per-user fallback below preserves failure isolation. */ }
      }
      for (const id of page.ids) {
        if (exhausted()) { limited = true; break pageLoop; }
        const user = byId.get(id);
        if (user && inAutomaticScope(user.id,scope)) {
          try {
            assertAutomaticRecipient(user.id,scope.key);
            if (!cleaned) {
              await prisma.pushDevice.deleteMany({ where: { userId: user.id, session: { expiresAt: { lte: new Date() } } } });
              await prisma.pushDelivery.deleteMany({ where: { deviceId: { in: user.pushDevices.map(d=>d.id) }, createdAt: { lt: new Date(now.getTime()-90*86400000) } } });
            }
            const trips = await prisma.trip.findMany({ where: { archivedAt: null, endDate: { gte: new Date(now.getTime()-86400000) }, startDate: { lte: new Date(now.getTime()+2*86400000) }, OR: [{ ownerId: user.id }, { participants: { some: { email: { equals: user.email, mode: "insensitive" }, status: "confirmed" } } }] }, include: { activities: true, bookings: true } });
            const items = trips.flatMap(trip=>duePushReminders(trip,user.notificationPreference,Date.now(),bookingStartedAt?.getTime(),cp)
              .filter(r=>bookingsEnabled||!r.key.startsWith("booking:"))
              .flatMap(reminder=>user.pushDevices.map(device=>({ trip,reminder,device,key:JSON.stringify([trip.id,reminder.key,device.id]) }))))
              .sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
            for (const {trip,reminder,device,key} of items) {
              if (cp.userId===user.id && key<=cp.item) continue;
              if (exhausted()) { limited=true; break pageLoop; }
              assertAutomaticRecipient(user.id,scope.key);
              if (device.userId!==user.id) { failed++; continue; }
              const prior = await prisma.pushDelivery.findUnique({ where: { deviceId_dedupeKey: { deviceId:device.id,dedupeKey:reminder.key } } });
              if (prior) skipped++;
              else if (dryRun) eligible++;
              else {
                await fence();
                const freshUser = await prisma.user.findUnique({ where:{id:user.id},include:{notificationPreference:true} });
                const freshTrip = freshUser && await prisma.trip.findFirst({ where:{id:trip.id,archivedAt:null,OR:[{ownerId:user.id},{participants:{some:{email:{equals:freshUser.email,mode:"insensitive"},status:"confirmed"}}}]},include:{activities:true,bookings:true} });
                const freshReminder = freshTrip && duePushReminders(freshTrip,freshUser!.notificationPreference,Date.now(),bookingStartedAt?.getTime(),cp)
                  .find(r=>r.key===reminder.key && r.eventAt===reminder.eventAt && (!r.key.startsWith("booking:") || r.dueAt===reminder.dueAt));
                if (freshReminder) {
                  assertAutomaticRecipient(user.id,scope.key);
                  if (exhausted()) { limited=true; break pageLoop; }
                  const validUntil = reminder.key.startsWith("booking:") ? Math.min(freshReminder.eventAt-1,freshReminder.dueAt+BOOKING_DISPATCH_DELAY_MS) : undefined;
                  attempted++;
                  pending.push(deliverPush(device,reminder.key,freshReminder.payload,undefined,validUntil).then(result=>{
                    if (result==="outside_window") skipped++;
                    else if (!["accepted","already_attempted"].includes(result)) failed++;
                  },()=>{ failed++; }));
                } else skipped++;
              }
              cp.userId=user.id; cp.item=key;
              if (pending.length >= SEND_CONCURRENCY) await drain();
            }
          } catch (e) {
            if (checkpointFailed || e instanceof PushError) throw e;
            failed++;
          }
        }
        cursor=id; cp.userId=""; cp.item="";
        scanned++;
      }
      if (!page.hasMore) { cp.complete=true; cursor=""; cp.userId=""; cp.item=""; }
      if (!pending.length) await commit();
    }
    await drain();
    limited ||= !cp.complete;
    const summary={mode:scope.mode,bookingsEnabled,dryRun,eligible,busy:false,attempted,scanned,skipped,failed,limited,pages,bookingWindowReset:reset};
    console.info("NAMI push reminders",summary); return summary;
  } finally {
    // Also drain on failures: never release the lease/return while transport
    // promises are still active, and never advance the failed checkpoint here.
    await Promise.all(pending);
    if (!dryRun) await prisma.pushJobState.updateMany({where:{id:JOB_ID,leaseUntil},data:{leaseUntil:new Date(0)}});
  }
}
