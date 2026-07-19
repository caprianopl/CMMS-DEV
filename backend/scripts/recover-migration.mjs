/**
 * recover-migration.mjs
 *
 * Why this script exists:
 * The migration `20260410000000_machine_document_types` was recorded as
 * started but never finished (`finished_at IS NULL`) in the
 * `_prisma_migrations` table. Prisma treats this as a failed migration and
 * blocks every subsequent `migrate deploy` with a P3009 error, preventing
 * the service from starting.
 *
 * This script:
 *   1. Connects to the database via DATABASE_URL.
 *   2. Checks whether `20260410000000_machine_document_types` exists in
 *      `_prisma_migrations` with `finished_at IS NULL`.
 *   3. If found, runs:
 *        npx prisma migrate resolve --rolled-back 20260410000000_machine_document_types
 *      which marks the migration as rolled back so Prisma can re-apply it.
 *   4. Runs `npx prisma migrate deploy` to apply all pending migrations.
 *   5. Exits 0 on success, 1 if anything goes wrong.
 *
 * The script is idempotent — if the migration is not stuck (already resolved
 * or never existed), it skips straight to `migrate deploy` without touching
 * anything.
 *
 * Usage:
 *   node scripts/recover-migration.mjs
 *   # or via npm (from the backend/ directory):
 *   npm run recover:migration
 */

import { PrismaClient } from '@prisma/client';
import { execSync } from 'node:child_process';

const MIGRATION_NAME = '20260410000000_machine_document_types';

const prisma = new PrismaClient();

async function main() {
  console.log(`🔍 Checking migration state for: ${MIGRATION_NAME}`);

  // Query the internal Prisma migrations table directly.
  const rows = await prisma.$queryRaw`
    SELECT migration_name, finished_at
    FROM _prisma_migrations
    WHERE migration_name = ${MIGRATION_NAME}
      AND finished_at IS NULL
  `;

  if (!rows || rows.length === 0) {
    console.log(`✅ Migration "${MIGRATION_NAME}" is not stuck — no action needed.`);
  } else {
    console.log(`⚠️  Found stuck migration: ${MIGRATION_NAME} (finished_at IS NULL)`);
    console.log(`🔧 Marking migration as rolled-back…`);

    execSync(
      `npx prisma migrate resolve --rolled-back "${MIGRATION_NAME}"`,
      {
        stdio: 'inherit',
        env: process.env,
      }
    );

    console.log(`✓ Migration "${MIGRATION_NAME}" marked as rolled-back.`);
  }

  console.log('\n🚀 Running prisma migrate deploy…');
  execSync('npx prisma migrate deploy', {
    stdio: 'inherit',
    env: process.env,
  });

  console.log('✅ prisma migrate deploy completed successfully.');
}

main()
  .catch((err) => {
    console.error('❌ recover-migration failed:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
