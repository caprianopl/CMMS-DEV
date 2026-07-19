CREATE TABLE "GlobalComponentManual" (
    "id" SERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "url" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "GlobalComponentManualAssignment" (
    "id" SERIAL PRIMARY KEY,
    "componentId" INTEGER NOT NULL,
    "globalManualId" INTEGER NOT NULL,
    CONSTRAINT "GlobalComponentManualAssignment_componentId_fkey"
        FOREIGN KEY ("componentId") REFERENCES "Component"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "GlobalComponentManualAssignment_globalManualId_fkey"
        FOREIGN KEY ("globalManualId") REFERENCES "GlobalComponentManual"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "GlobalComponentManualAssignment_componentId_globalManualId_key"
        UNIQUE ("componentId", "globalManualId")
);
