import { createHash } from "crypto";
import { cookies } from "next/headers";
import { prisma } from "../../../../lib/prisma";
import { attestationOpen, summarizePrivileges } from "../../../../lib/runtime-attestation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const origin = "https://mova-web-flax.vercel.app";

const reply = (body: unknown, status: number) => Response.json(body, {
  status, headers: { "Cache-Control": "private, no-store", "Vary": "Cookie", "X-Content-Type-Options": "nosniff" },
});

// Temporary, fixed-query attestation. No SQL, identifiers or destinations from requests.
export async function POST(request: Request) {
  const pilot = process.env.NAMI_RUNTIME_ATTESTATION_USER_ID;
  const expired = () => !attestationOpen();
  if (expired()) return reply({ error: "Unavailable" }, 404);
  const url = new URL(request.url);
  if (url.origin !== origin || request.headers.get("origin") !== origin ||
      request.headers.get("sec-fetch-site") !== "same-origin" || url.search) return reply({ error: "Forbidden" }, 403);
  // Next.js can expose an empty POST as a non-null stream. Reject actual bytes,
  // not the presence of the stream; never collect or interpret request content.
  if (request.body) {
    const reader = request.body.getReader();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const empty = await Promise.race([
        (async () => { for (;;) { const part = await reader.read(); if (part.done) return true; if (part.value.byteLength > 0) return false; } })(),
        new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), 1000); }),
      ]);
      if (!empty) return reply({ error: "Forbidden" }, 403);
    } catch { return reply({ error: "Forbidden" }, 403); }
    finally { clearTimeout(timer); void reader.cancel().catch(() => undefined); }
  }
  let result: unknown;
  const rollback = new Error("rollback-attestation");
  try {
    const token = (await cookies()).get("mova_session")?.value;
    if (!token) return reply({ error: "Forbidden" }, 403);
    if (expired()) return reply({ error: "Unavailable" }, 404);
    await prisma.$transaction(async tx => {
      // First statement: all subsequent reads, including authentication, are read-only.
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await tx.$executeRaw`SET LOCAL statement_timeout = '3000ms'`;
      const session = await tx.authSession.findUnique({
        where: { tokenHash: createHash("sha256").update(token).digest("hex") },
        select: { userId: true, expiresAt: true },
      });
      if (!session || session.userId !== pilot || session.expiresAt <= new Date()) throw new Error("denied");
      const identity = await tx.$queryRaw<Parameters<typeof summarizePrivileges>[0]>`SELECT current_user::text AS current_user, session_user::text AS session_user,
        r.rolbypassrls AS bypassrls, r.rolsuper AS superuser,
        current_setting('transaction_read_only') = 'on' AS read_only,
        has_schema_privilege(current_user,'public','CREATE') AS schema_create
        FROM pg_roles r WHERE r.rolname=current_user`;
      const tables = await tx.$queryRaw<Parameters<typeof summarizePrivileges>[1]>`SELECT names.name AS table_name, c.oid IS NOT NULL AS present,
        pg_get_userbyid(c.relowner) AS owner, c.relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AS runtime_owner,
        c.relrowsecurity AS rls, c.relforcerowsecurity AS force_rls,
        has_table_privilege(current_user,c.oid,'SELECT') AS can_select,
        has_table_privilege(current_user,c.oid,'INSERT') AS can_insert,
        has_table_privilege(current_user,c.oid,'UPDATE') AS can_update,
        has_table_privilege(current_user,c.oid,'DELETE') AS can_delete,
        has_table_privilege(current_user,c.oid,'REFERENCES') AS can_reference
        FROM (VALUES ('User'),('AuthSession'),('PushDevice'),('PushDelivery'),('PushJobState')) names(name)
        LEFT JOIN pg_class c ON c.relname=names.name AND c.relnamespace='public'::regnamespace
        ORDER BY names.name`;
      result = summarizePrivileges(identity, tables);
      throw rollback; // Prisma rolls back even on success; never commit this diagnostic.
    }, { maxWait: 2000, timeout: 5000 });
  } catch (error) {
    if (expired()) return reply({ error: "Unavailable" }, 404);
    if (error === rollback && result) return reply(result, 200);
    // Never return/log database errors, session identifiers or connection details.
    return reply({ error: "Attestation unavailable or access denied" }, 403);
  }
  return reply({ error: "Attestation unavailable" }, 503);
}
