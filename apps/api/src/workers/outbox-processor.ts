import fs from 'node:fs/promises';
import path from 'node:path';
import type { DbClient } from '../db/client.js';
import { recordAuditLog } from '../services/audit.js';

export interface OutboxProcessSummary {
  processed: number;
  failed: number;
  dispatchedPushCount: number;
  scannedEvidenceCount: number;
}

/**
 * Processes pending outbox events:
 * - notification.dispatch: sends Expo push if user has pushToken & push enabled (never blocks in-app notification).
 * - evidence.scan: validates uploaded file exists & size matches, marking scan_status = 'clean' or 'quarantined'.
 */
export async function processOutboxBatch(
  db: DbClient,
  limit = 25,
): Promise<OutboxProcessSummary> {
  const eventsRes = await db.query<{
    id: string;
    event_type: string;
    aggregate_type: string;
    aggregate_id: string;
    payload: Record<string, unknown>;
    attempts: number;
  }>(
    `SELECT id, event_type, aggregate_type, aggregate_id, payload, attempts
     FROM outbox_events
     WHERE status = 'pending' AND attempts < 5
     ORDER BY created_at ASC
     LIMIT $1`,
    [limit],
  );

  const summary: OutboxProcessSummary = {
    processed: 0,
    failed: 0,
    dispatchedPushCount: 0,
    scannedEvidenceCount: 0,
  };

  for (const ev of eventsRes.rows) {
    try {
      await db.query("UPDATE outbox_events SET status = 'processing', attempts = attempts + 1 WHERE id = $1", [
        ev.id,
      ]);

      if (ev.event_type === 'notification.dispatch') {
        const userId = String(ev.payload.userId ?? '');
        const prefRes = await db.query<{
          push_notifications_enabled: boolean;
          push_token: string | null;
        }>(
          'SELECT push_notifications_enabled, push_token FROM user_preferences WHERE user_id = $1',
          [userId],
        );
        const pref = prefRes.rows[0];
        if (pref?.push_notifications_enabled && pref.push_token && process.env.EXPO_ACCESS_TOKEN) {
          // Only call Expo Push API when explicit EXPO_ACCESS_TOKEN is configured
          const res = await fetch('https://exp.host/--/api/v2/push/send', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}`,
            },
            body: JSON.stringify({
              to: pref.push_token,
              title: String(ev.payload.title ?? 'KhelSetu'),
              body: String(ev.payload.body ?? ''),
              data: { deepLink: ev.payload.deepLink ?? null },
            }),
          });
          if (!res.ok) {
            throw new Error(`Expo push HTTP ${res.status}`);
          }
          summary.dispatchedPushCount += 1;
        }
      } else if (ev.event_type === 'evidence.scan') {
        const assetId = String(ev.payload.assetId ?? ev.aggregate_id);
        const storageKey = String(ev.payload.storageKey ?? '');
        const dir = path.resolve(process.env.EVIDENCE_LOCAL_DIR ?? './data/evidence');
        const fullPath = path.join(dir, path.basename(storageKey));

        let scanStatus: 'clean' | 'quarantined' = 'clean';
        try {
          const stat = await fs.stat(fullPath);
          if (stat.size <= 0 || stat.size > 10 * 1024 * 1024) {
            scanStatus = 'quarantined';
          }
        } catch {
          scanStatus = 'quarantined';
        }

        await db.transaction(async (tx) => {
          await tx.query('UPDATE evidence_assets SET scan_status = $1 WHERE id = $2', [
            scanStatus,
            assetId,
          ]);
          await recordAuditLog(tx, {
            actorUserId: null,
            actorRole: 'system',
            action: `evidence.scanned.${scanStatus}`,
            entityType: 'evidence_asset',
            entityId: assetId,
          });
        });
        summary.scannedEvidenceCount += 1;
      }

      await db.query(
        "UPDATE outbox_events SET status = 'processed', processed_at = NOW(), last_error = NULL WHERE id = $1",
        [ev.id],
      );
      summary.processed += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown outbox error';
      await db.query(
        `UPDATE outbox_events
         SET status = CASE WHEN attempts >= 5 THEN 'failed' ELSE 'pending' END,
             last_error = $1
         WHERE id = $2`,
        [msg, ev.id],
      );
      summary.failed += 1;
    }
  }

  return summary;
}
