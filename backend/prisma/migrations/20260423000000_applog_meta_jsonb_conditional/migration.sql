-- Conditionally convert AppLog.meta to JSONB only when the column is not
-- already JSONB (i.e. legacy TEXT/VARCHAR schema). This migration is
-- idempotent: if the column is already JSONB it is a no-op.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'AppLog'
      AND column_name = 'meta'
      AND udt_name <> 'jsonb'
  ) THEN
    ALTER TABLE "AppLog" DROP COLUMN "meta";
    ALTER TABLE "AppLog" ADD COLUMN "meta" JSONB;
  END IF;
END $$;
