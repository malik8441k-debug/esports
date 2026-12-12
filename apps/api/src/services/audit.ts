import type { UserRole } from '@khelsetu/shared';
import type { DbExecutor } from '../db/client.js';

export async function recordAuditLog(
  tx: DbExecutor,
  params: {
    actorUserId: string | null;
    actorRole: UserRole | 'system';
    action: string;
    entityType: string;
    entityId: string;
    reason?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO audit_log (id, actor_user_id, actor_role, action, entity_type, entity_id, reason, metadata)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      params.actorUserId,
      params.actorRole,
      params.action,
      params.entityType,
      params.entityId,
      params.reason ?? null,
      JSON.stringify(params.metadata ?? {}),
    ],
  );
}

export async function enqueueOutboxEvent(
  tx: DbExecutor,
  params: {
    eventType: string;
    aggregateType: string;
    aggregateId: string;
    payload: Record<string, unknown>;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO outbox_events (id, event_type, aggregate_type, aggregate_id, payload, status)
     VALUES (gen_random_uuid(), $1, $2, $3, $4::jsonb, 'pending')`,
    [
      params.eventType,
      params.aggregateType,
      params.aggregateId,
      JSON.stringify(params.payload),
    ],
  );
}

export type NotificationCategory =
  | 'registration'
  | 'check_in'
  | 'match'
  | 'result_deadline'
  | 'dispute'
  | 'event_change'
  | 'prize_status'
  | 'system';

export async function createNotification(
  tx: DbExecutor,
  params: {
    userId: string;
    category: NotificationCategory;
    isEssential?: boolean;
    title: string;
    body: string;
    deepLink?: string | null;
  },
): Promise<void> {
  const isEssential = params.isEssential ?? true;

  if (!isEssential) {
    const pref = await tx.query<{ non_essential_notifications: boolean }>(
      'SELECT non_essential_notifications FROM user_preferences WHERE user_id = $1',
      [params.userId],
    );
    if (pref.rows[0] && !pref.rows[0].non_essential_notifications) {
      return;
    }
  }

  const notifRes = await tx.query<{ id: string }>(
    `INSERT INTO notifications (id, user_id, category, is_essential, title, body, deep_link)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [
      params.userId,
      params.category,
      isEssential,
      params.title,
      params.body,
      params.deepLink ?? null,
    ],
  );

  await enqueueOutboxEvent(tx, {
    eventType: 'notification.dispatch',
    aggregateType: 'notification',
    aggregateId: notifRes.rows[0].id,
    payload: {
      notificationId: notifRes.rows[0].id,
      userId: params.userId,
      category: params.category,
      title: params.title,
      body: params.body,
      deepLink: params.deepLink ?? null,
    },
  });
}

export async function notifyEntryMembers(
  tx: DbExecutor,
  params: {
    entryId: string;
    category: NotificationCategory;
    title: string;
    body: string;
    deepLink?: string | null;
  },
): Promise<void> {
  const members = await tx.query<{ user_id: string }>(
    'SELECT user_id FROM entry_members WHERE entry_id = $1',
    [params.entryId],
  );
  for (const m of members.rows) {
    await createNotification(tx, {
      userId: m.user_id,
      category: params.category,
      isEssential: true,
      title: params.title,
      body: params.body,
      deepLink: params.deepLink ?? null,
    });
  }
}
