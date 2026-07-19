/**
 * fix-stuck-migration.mjs
 *
 * Why this script exists:
 * When a Prisma migration fails mid-run (e.g. due to a network blip, OOM kill,
 * or a SQL error), the `_prisma_migrations` table records the migration as
 * started but never finished (`finished_at IS NULL`). Prisma then refuses to
 * run `migrate deploy` until the stuck entry is resolved, blocking every
 * subsequent deployment.
 *
 * This script:
 *   1. Connects to the database via DATABASE_URL.
 *   2. Queries `_prisma_migrations` for any rows where `finished_at IS NULL`.
 *   3. For each stuck migration, runs:
 *        npx prisma migrate resolve --rolled-back "<migration_name>"
 *      which marks the migration as rolled back so Prisma can re-apply it on
 *      the next `migrate deploy`.
 *   4. Exits 0 on success, 1 if anything goes wrong.
 *
 * The script is idempotent – running it when there are no stuck migrations is
 * a no-op and exits successfully.
 *
 * Usage:
 *   node scripts/fix-stuck-migration.mjs
 *   # or via npm:
 *   npm run fix:migration   (run from the backend/ directory)
 */

import { PrismaClient } from '@prisma/client';
import { execSync } from 'node:child_process';

const prisma = new PrismaClient();

async function main() {
  console.log('🔍 Checking for stuck Prisma migrations (finished_at IS NULL)…');

  // Query the internal Prisma migrations table directly.
  // $queryRaw returns an array of plain objects.
  const stuckMigrations = await prisma.$queryRaw`
    SELECT migration_name
    FROM _prisma_migrations
    WHERE finished_at IS NULL
    ORDER BY started_at ASC
  `;

  if (!stuckMigrations || stuckMigrations.length === 0) {
    console.log('✅ No stuck migrations found. Nothing to do.');
    return;
  }

  console.log(`⚠️  Found ${stuckMigrations.length} stuck migration(s):`);
  for (const row of stuckMigrations) {
    console.log(`   • ${row.migration_name}`);
  }

  let recovered = 0;
  let failed = 0;

  for (const row of stuckMigrations) {
    const name = row.migration_name;
    console.log(`\n🔧 Resolving migration as rolled-back: ${name}`);
    try {
      execSync(`npx prisma migrate resolve --rolled-back "${name}"`, {
        stdio: 'inherit',
        // Ensure Prisma picks up DATABASE_URL from the current environment.
        env: process.env,
      });
      console.log(`   ✓ Resolved: ${name}`);
      recovered++;
    } catch (err) {
      console.error(`   ✗ Failed to resolve: ${name}`);
      console.error(`     ${err.message}`);
      failed++;
    }
  }

  console.log('\n─────────────────────────────────────────');
  console.log(`📊 Summary: ${recovered} resolved, ${failed} failed`);

  if (failed > 0) {
    console.error('❌ Some migrations could not be resolved. Check the output above.');
    process.exit(1);
  }

  console.log('🎉 All stuck migrations resolved. You can now run `prisma migrate deploy`.');
}

main()
  .catch((err) => {
    console.error('❌ Unexpected error:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
