import { createDbClient } from './client.js';
import { runMigrations } from './migrate.js';
import { seedDatabase } from './seed.js';

async function main() {
  const db = await createDbClient();
  try {
    await runMigrations(db);
    await seedDatabase(db);
    console.log('Database seeded successfully.');
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
