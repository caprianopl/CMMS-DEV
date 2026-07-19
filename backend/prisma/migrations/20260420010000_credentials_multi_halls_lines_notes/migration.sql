ALTER TABLE "Credential"
  ADD COLUMN "notes" TEXT,
  ADD COLUMN "hallIds" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  ADD COLUMN "lineIds" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[];

UPDATE "Credential"
SET "hallIds" = ARRAY["hallId"]
WHERE "hallId" IS NOT NULL;

UPDATE "Credential"
SET "lineIds" = ARRAY["lineId"]
WHERE "lineId" IS NOT NULL;
