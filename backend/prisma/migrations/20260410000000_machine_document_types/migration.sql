CREATE TABLE IF NOT EXISTS "MachineDocumentType" (
    "id" SERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "url" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE IF NOT EXISTS "MachineDocumentTypeAssignment" (
    "id" SERIAL PRIMARY KEY,
    "machineId" INTEGER NOT NULL,
    "machineDocumentTypeId" INTEGER NOT NULL
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'MachineDocumentTypeAssignment_machineId_fkey'
    ) THEN
        ALTER TABLE "MachineDocumentTypeAssignment"
            ADD CONSTRAINT "MachineDocumentTypeAssignment_machineId_fkey"
            FOREIGN KEY ("machineId") REFERENCES "Machine"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'MachineDocumentTypeAssignment_machineDocumentTypeId_fkey'
    ) THEN
        ALTER TABLE "MachineDocumentTypeAssignment"
            ADD CONSTRAINT "MachineDocumentTypeAssignment_machineDocumentTypeId_fkey"
            FOREIGN KEY ("machineDocumentTypeId") REFERENCES "MachineDocumentType"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'MachineDocumentTypeAssignment_machineId_machineDocumentTypeId_key'
    ) THEN
        ALTER TABLE "MachineDocumentTypeAssignment"
            ADD CONSTRAINT "MachineDocumentTypeAssignment_machineId_machineDocumentTypeId_key"
            UNIQUE ("machineId", "machineDocumentTypeId");
    END IF;
END $$;