-- NAMI-CR-024 additive proposal. NOT APPLIED. Execute only after separate authorization.
-- Uses the existing application table owner; no CREATE ROLE / SET ROLE / ownership transfer.
-- Do not run historical SQLite migrations or the superseded pilot SQL.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = public, pg_catalog;
-- Fail closed: this proposal requires the existing table owner, not a grant-only role.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('"User"'::regclass, '"AuthSession"'::regclass)
             AND pg_get_userbyid(relowner) <> current_user) THEN
    RAISE EXCEPTION 'Push migration requires the existing application table owner';
  END IF;
END $$;
-- CreateTable
CREATE TABLE "PushDevice" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "deviceHash" TEXT NOT NULL,
    "endpointHash" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "keyVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastTestAt" TIMESTAMP(3),

    CONSTRAINT "PushDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PushDelivery" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'claimed',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PushDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PushJobState" (
    "id" TEXT NOT NULL,
    "leaseUntil" TIMESTAMP(3) NOT NULL,
    "cursorUserId" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "PushJobState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PushDevice_endpointHash_key" ON "PushDevice"("endpointHash");

-- CreateIndex
CREATE INDEX "PushDevice_sessionId_userId_idx" ON "PushDevice"("sessionId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "PushDevice_userId_deviceHash_key" ON "PushDevice"("userId", "deviceHash");

-- CreateIndex
CREATE INDEX "PushDelivery_createdAt_idx" ON "PushDelivery"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PushDelivery_deviceId_dedupeKey_key" ON "PushDelivery"("deviceId", "dedupeKey");

-- CreateIndex
CREATE UNIQUE INDEX "AuthSession_id_userId_key" ON "AuthSession"("id", "userId");

-- AddForeignKey
ALTER TABLE "PushDevice" ADD CONSTRAINT "PushDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushDevice" ADD CONSTRAINT "PushDevice_sessionId_userId_fkey" FOREIGN KEY ("sessionId", "userId") REFERENCES "AuthSession"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Browser/PostgREST roles must never read encrypted subscriptions or the ledger.
ALTER TABLE "PushDevice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PushDelivery" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PushJobState" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "PushDevice", "PushDelivery", "PushJobState" FROM PUBLIC;
-- Remove every inherited default ACL grant, including service_role (BYPASSRLS).
-- This does not change cluster roles or default privileges on other objects.
DO $$ DECLARE grant_row record; BEGIN
  FOR grant_row IN
    SELECT DISTINCT r.rolname FROM pg_class c
    CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles r ON r.oid=a.grantee
    WHERE c.oid IN ('"PushDevice"'::regclass,'"PushDelivery"'::regclass,'"PushJobState"'::regclass)
      AND a.grantee <> c.relowner
  LOOP
    EXECUTE format('REVOKE ALL ON "PushDevice", "PushDelivery", "PushJobState" FROM %I', grant_row.rolname);
  END LOOP;
END $$;
-- BYPASSRLS does not bypass table ACLs. Membership in an owner role can, however,
-- restore access: abort rather than silently accepting that configuration.
DO $$ DECLARE denied_role text; table_name text; privilege_name text; BEGIN
  FOREACH denied_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=denied_role) THEN
      FOREACH table_name IN ARRAY ARRAY['PushDevice','PushDelivery','PushJobState'] LOOP
        FOREACH privilege_name IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] LOOP
          IF has_table_privilege(denied_role,format('public.%I',table_name),privilege_name) THEN
            RAISE EXCEPTION 'Unexpected effective Push privilege for role %', denied_role;
          END IF;
        END LOOP;
      END LOOP;
    END IF;
  END LOOP;
END $$;
-- No RLS policy is granted to browser roles. Runtime must be the table owner.
-- Verify default ACLs, application role and effective privileges before enabling the gate.
COMMIT;
