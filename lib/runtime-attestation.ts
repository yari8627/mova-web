import { createHash } from "crypto";
import { cookies } from "next/headers";
import { prisma } from "./prisma";

// Releasing after this absolute deadline requires another reviewed source change.
const maximumDeadline = Date.parse("2026-12-05T00:00:00.000Z");
export function attestationOpen() {
  const until = Date.parse(process.env.NAMI_RUNTIME_ATTESTATION_UNTIL || "");
  const now = Date.now();
  return process.env.VERCEL_ENV === "production" && process.env.NAMI_RUNTIME_ATTESTATION_ENABLED === "true" &&
    Boolean(process.env.NAMI_RUNTIME_ATTESTATION_USER_ID) && Number.isFinite(until) &&
    now < Math.min(until, maximumDeadline) && until - now <= 15 * 60_000;
}

// Page access checks only session identity; catalog reads happen exclusively on POST.
export async function pilotCanOpenPage() {
  if (!attestationOpen()) return false;
  let allowed = false;
  const rollback = new Error("rollback-page-check");
  try {
    const token = (await cookies()).get("mova_session")?.value;
    if (!token) return false;
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await tx.$executeRaw`SET LOCAL statement_timeout = '3000ms'`;
      const session = await tx.authSession.findUnique({
        where: { tokenHash: createHash("sha256").update(token).digest("hex") },
        select: { userId: true, expiresAt: true },
      });
      allowed = Boolean(session && session.userId === process.env.NAMI_RUNTIME_ATTESTATION_USER_ID && session.expiresAt > new Date());
      throw rollback;
    }, { maxWait: 2000, timeout: 5000 });
  } catch (error) { return error === rollback && allowed && attestationOpen(); }
  return false;
}

type Identity = { current_user: string; session_user: string; bypassrls: boolean; superuser: boolean; read_only: boolean; schema_create: boolean };
type Table = { table_name: string; present: boolean; runtime_owner: boolean | null; force_rls: boolean | null; rls: boolean | null; can_select: boolean | null; can_insert: boolean | null; can_update: boolean | null; can_delete: boolean | null; can_reference: boolean | null };
export function summarizePrivileges(identity: Identity[], tables: Table[]) {
  const actor = identity[0];
  if (!actor || identity.length !== 1 || tables.length !== 5) throw new Error("Invalid catalog result");
  const existing = tables.filter(t => ["User", "AuthSession"].includes(t.table_name));
  const push = tables.filter(t => ["PushDevice", "PushDelivery", "PushJobState"].includes(t.table_name));
  const ownerCanAccess = (t: Table) => t.runtime_owner === true && (!t.force_rls || actor.bypassrls || actor.superuser);
  const baseline = actor.read_only && actor.schema_create && existing.length === 2 &&
    existing.every(t => t.present && ownerCanAccess(t) && t.can_select && t.can_reference);
  const absent = push.length === 3 && push.every(t => !t.present);
  const ready = push.length === 3 && push.every(t => t.present && ownerCanAccess(t) && t.rls && t.can_select && t.can_insert && t.can_update && t.can_delete);
  return { current_user: actor.current_user, session_user: actor.session_user, bypassrls: actor.bypassrls,
    privileges: baseline && absent ? "COMPATIBLE_PRE_MIGRATION" : baseline && ready ? "COMPATIBLE_EXISTING_PUSH" : "BLOCKED" };
}
