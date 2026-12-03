import type { Prisma, PrismaClient } from "@prisma/client";
import { randomUUID } from "crypto";
import { PushError } from "./push-policy";
import { pushHash } from "./push-crypto";
export type PushContext = { userId: string; sessionId: string };
type Db = PrismaClient;
type DeviceData = Pick<Prisma.PushDeviceUncheckedCreateInput, "id" | "userId" | "deviceHash" | "endpointHash" | "fingerprint" | "ciphertext" | "keyVersion">;
export class PushStore {
  constructor(private db: Db) {}
  private scope(actor: PushContext, deviceHash: string) { return { ...actor, deviceHash, session: { expiresAt: { gt: new Date() } } }; }
  current(actor: PushContext, deviceHash: string) { return this.db.pushDevice.findFirst({ where: this.scope(actor, deviceHash) }); }
  async register(actor: PushContext, data: DeviceData) {
    // Never upsert by endpoint alone: an endpoint belonging to another user is not transferable.
    if (data.userId !== actor.userId || data.id !== pushHash(`${actor.userId}:${data.endpointHash}`)) throw new PushError(403, "Identità non valida.");
    return this.db.$transaction(async tx => {
      const session = await tx.authSession.findFirst({ where: { id: actor.sessionId, userId: actor.userId, expiresAt: { gt: new Date() } } });
      if (!session) throw new PushError(401, "Sessione scaduta.");
      const known = await tx.pushDevice.findUnique({ where: { endpointHash: data.endpointHash } });
      if (known && known.userId !== actor.userId) throw new PushError(409, "Sottoscrizione già associata. Disattiva e riattiva nel browser.");
      if (await tx.pushDevice.count({ where: { userId: actor.userId } }) >= 10 && !known) throw new PushError(429, "Limite dispositivi raggiunto.");
      await tx.pushDevice.deleteMany({ where: { userId: actor.userId, deviceHash: data.deviceHash, id: { not: data.id } } });
      return tx.pushDevice.upsert({ where: { id: data.id }, create: { ...data, sessionId: actor.sessionId }, update: { ...data, sessionId: actor.sessionId } });
    }, { isolationLevel: "Serializable" });
  }
  revoke(actor: PushContext, deviceHash: string) { return this.db.pushDevice.deleteMany({ where: this.scope(actor, deviceHash) }); }
  async claim(deviceId: string, dedupeKey: string, testActor?: PushContext) {
    // The unique constraint is the concurrency boundary; no read-then-send race.
    try {
      return await this.db.$transaction(async tx => {
        const device = await tx.pushDevice.findFirst({ where: { id: deviceId, ...(testActor || {}), session: { expiresAt: { gt: new Date() } } } });
        if (!device) throw new PushError(410, "Sottoscrizione non attiva.");
        const prior = await tx.pushDelivery.findUnique({ where: { deviceId_dedupeKey: { deviceId, dedupeKey } } });
        if (prior) return null;
        if (testActor) {
          const limited = await tx.pushDevice.updateMany({ where: { id: deviceId, ...testActor, OR: [{ lastTestAt: null }, { lastTestAt: { lt: new Date(Date.now() - 60000) } }] }, data: { lastTestAt: new Date() } });
          if (!limited.count) throw new PushError(429, "Attendi un minuto prima di un'altra prova.");
        }
        return tx.pushDelivery.create({ data: { id: randomUUID(), deviceId, dedupeKey } });
      });
    } catch (e) { if ((e as { code?: string }).code === "P2002") return null; throw e; }
  }
}
