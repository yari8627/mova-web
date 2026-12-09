import { prisma } from "./prisma";
import { pushConfig } from "./push-server";
import { deliverPush } from "./push-delivery";
import { duePushReminders } from "./push-reminders";
import { automaticPilotId, assertAutomaticPilot } from "./push-pilot-scope";
import { PushError } from "./push-policy";

export async function runPushScheduler(now = new Date(), dryRun = false) {
  const pilot = automaticPilotId();
  if (!pushConfig() || (!dryRun && process.env.NAMI_PUSH_SEND_ENABLED !== "true")) throw new PushError(503, "Invio push non abilitato.");
  const id = "reminders-pilot-v1", leaseUntil = new Date(now.getTime() + 5 * 60000);
  if (!dryRun) {
  await prisma.pushJobState.upsert({ where: { id }, create: { id, leaseUntil: new Date(0) }, update: {} });
  const locked = await prisma.pushJobState.updateMany({ where: { id, leaseUntil: { lt: now } }, data: { leaseUntil } });
  if (!locked.count) return { busy: true, attempted: 0 };
  const state = await prisma.pushJobState.findUniqueOrThrow({ where: { id } });
  }
  let cursor = "", attempted = 0, scanned = 0, skipped = 0, failed = 0, eligible = 0;
  const deadline = Date.now() + 40000;
  try {
    if (!dryRun) {
    await prisma.pushDevice.deleteMany({ where: { userId: pilot, session: { expiresAt: { lte: now } } } });
    await prisma.pushDelivery.deleteMany({ where: { deviceId: { in: (await prisma.pushDevice.findMany({ where: { userId: pilot }, select: { id: true } })).map(d => d.id) }, createdAt: { lt: new Date(now.getTime() - 90 * 86400000) } } });
    }
    // Exact pilot filter, including nested devices; never use the global cursor.
    const users = await prisma.user.findMany({ where: { id: pilot, pushDevices: { some: { userId: pilot, session: { expiresAt: { gt: now } } } } }, orderBy: { id: "asc" }, take: 50, include: { notificationPreference: true, pushDevices: { where: { userId: pilot, session: { expiresAt: { gt: now } } }, take: 10 } } });
    userLoop: for (const user of users) {
      assertAutomaticPilot(user.id);
      const trips = await prisma.trip.findMany({ where: { archivedAt: null, endDate: { gte: new Date(now.getTime() - 86400000) }, startDate: { lte: new Date(now.getTime() + 8 * 86400000) }, OR: [{ ownerId: user.id }, { participants: { some: { email: { equals: user.email, mode: "insensitive" }, status: "confirmed" } } }] }, include: { activities: true, bookings: true } });
      for (const trip of trips) for (const reminder of duePushReminders(trip, user.notificationPreference, now.getTime())) for (const device of user.pushDevices) {
        assertAutomaticPilot(device.userId);
        if (attempted >= 20 || Date.now() > deadline) break userLoop;
        const prior = await prisma.pushDelivery.findUnique({ where: { deviceId_dedupeKey: { deviceId: device.id, dedupeKey: reminder.key } } });
        if (prior) { skipped++; continue; }
        if (dryRun) { eligible++; continue; }
        // Re-read membership, preferences and event immediately before each send.
        const freshUser = await prisma.user.findUnique({ where: { id: user.id }, include: { notificationPreference: true } });
        if (!freshUser) continue;
        const freshTrip = await prisma.trip.findFirst({ where: { id: trip.id, archivedAt: null, OR: [{ ownerId: user.id }, { participants: { some: { email: { equals: freshUser.email, mode: "insensitive" }, status: "confirmed" } } }] }, include: { activities: true, bookings: true } });
        const freshReminder = freshTrip && duePushReminders(freshTrip, freshUser.notificationPreference, Date.now()).find(r => r.key === reminder.key);
        if (!freshReminder) continue;
        assertAutomaticPilot(freshUser.id);
        assertAutomaticPilot(device.userId);
        attempted++;
        try { const result = await deliverPush(device, reminder.key, freshReminder.payload); if (!["accepted", "already_attempted"].includes(result)) failed++; }
        catch { failed++; } // A single invalid device cannot starve the remaining accounts.
      }
      cursor = user.id; scanned++;
    }
    if (scanned === users.length && users.length < 50) cursor = "";
    const summary = { dryRun, eligible, busy: false, attempted, scanned, skipped, failed, limited: attempted >= 20 || Date.now() > deadline };
    console.info("NAMI push reminders", summary); return summary;
  } finally {
    // Do not release a newer lease if this invocation ran beyond its deadline.
    if (!dryRun) await prisma.pushJobState.updateMany({ where: { id, leaseUntil }, data: { cursorUserId: cursor, leaseUntil: new Date(0) } });
  }
}
