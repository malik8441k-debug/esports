import { createDbClient } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { processOutboxBatch } from './outbox-processor.js';

async function main() {
  const db = await createDbClient();
  try {
    await runMigrations(db);
    const summary = await processOutboxBatch(db, 50);
    console.log('Outbox batch processed:', JSON.stringify(summary));
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error('Outbox worker failed:', err);
  process.exit(1);
});
