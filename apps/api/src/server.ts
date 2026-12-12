import { createDbClient } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { seedDatabase } from './db/seed.js';
import { buildApp } from './app.js';

async function main() {
  const port = Number(process.env.PORT || 4000);
  const host = process.env.HOST || '0.0.0.0';

  const db = await createDbClient();
  if (process.env.AUTO_MIGRATE !== 'false') {
    await runMigrations(db);
  }
  if (process.env.AUTO_SEED !== 'false') {
    await seedDatabase(db);
  }

  const app = await buildApp({ db, logger: true });

  const shutdown = async () => {
    await app.close();
    await db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ port, host });
}

main().catch((err) => {
  console.error('Failed to start KhelSetu API:', err);
  process.exit(1);
});
