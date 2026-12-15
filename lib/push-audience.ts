import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import type { AutomaticScope } from "./push-pilot-scope";
export const PUSH_PAGE_SIZE = 50;

export async function pushAudienceEnd(scope: AutomaticScope) {
  return scope.pilot || (await prisma.user.findFirst({ orderBy: { id: "desc" }, select: { id: true } }))?.id || "";
}
export async function pushAudiencePage(scope: AutomaticScope, cursor: string, now: Date, throughUserId: string) {
  const deviceWhere = { ...(scope.pilot ? { userId: scope.pilot } : {}), session: { expiresAt: { gt: now } } };
  const include = { notificationPreference: true, pushDevices: { where: deviceWhere, orderBy: { id: "asc" as const }, take: 10 } };
  if (scope.mode === "pilot") {
    const users = await prisma.user.findMany({ where: { id: scope.pilot, pushDevices: { some: deviceWhere } }, orderBy: { id: "asc" }, take: PUSH_PAGE_SIZE + 1, include });
    return { users: users.slice(0,PUSH_PAGE_SIZE), ids: users.slice(0,PUSH_PAGE_SIZE).map(u=>u.id), hasMore: users.length > PUSH_PAGE_SIZE };
  }
  // Match the existing JS SHA-256 cohort exactly, before LIMIT/keyset pagination.
  // PostgreSQL's core sha256(bytea) needs no extension or new bucket/backfill.
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT u."id" FROM "User" u
    WHERE u."id" > ${cursor} AND u."id" <= ${throughUserId}
      AND EXISTS (SELECT 1 FROM "PushDevice" d JOIN "AuthSession" s
        ON s."id" = d."sessionId" AND s."userId" = d."userId"
        WHERE d."userId" = u."id" AND s."expiresAt" > ${now})
      AND (('x' || substr(encode(sha256(convert_to('nami-rollout:' || u."id",'UTF8')),'hex'),1,8))::bit(32)::bigint % 100) < ${scope.percent}
    ORDER BY u."id" ASC LIMIT ${PUSH_PAGE_SIZE + 1}`);
  const ids = rows.slice(0,PUSH_PAGE_SIZE).map(r=>r.id);
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids }, pushDevices: { some: deviceWhere } }, orderBy: { id: "asc" }, include }) : [];
  return { users, ids, hasMore: rows.length > PUSH_PAGE_SIZE };
}
