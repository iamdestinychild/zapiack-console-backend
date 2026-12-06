-- Staff sign in with a passkey or a code emailed to them. The password column is retired, not dropped.
ALTER TABLE "staff" ALTER COLUMN "passwordHash" DROP NOT NULL;

CREATE TABLE "staff_passkeys" (
    "id" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "publicKey" BYTEA NOT NULL,
    "counter" INTEGER NOT NULL DEFAULT 0,
    "transports" TEXT[],
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),

    CONSTRAINT "staff_passkeys_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "staff_passkeys_staffId_idx" ON "staff_passkeys"("staffId");

ALTER TABLE "staff_passkeys" ADD CONSTRAINT "staff_passkeys_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "staff"("id") ON DELETE CASCADE ON UPDATE CASCADE;
