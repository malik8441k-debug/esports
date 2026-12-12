import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DbClient } from '../db/client.js';
import { requireAuth } from '../http/auth.js';
import { AppError, parseBody } from '../http/errors.js';
import {
  signEvidenceUploadToken,
  verifyEvidenceUploadToken,
} from '../security/crypto.js';
import { enqueueOutboxEvent, recordAuditLog } from '../services/audit.js';

const SignUploadSchema = z.object({
  tournamentId: z.string().uuid().optional(),
  matchId: z.string().uuid().optional(),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  byteSize: z.number().int().min(1).max(10 * 1024 * 1024),
});

const UploadPayloadSchema = z.object({
  base64Content: z.string().min(4).max(15 * 1024 * 1024),
});

export async function registerEvidenceRoutes(app: FastifyInstance, db: DbClient): Promise<void> {
  app.post('/api/v1/evidence/sign-upload', async (req, reply) => {
    const auth = requireAuth(req);
    const body = parseBody(SignUploadSchema, req.body);

    const assetId = crypto.randomUUID();
    const ext = body.mimeType === 'image/png' ? 'png' : body.mimeType === 'image/webp' ? 'webp' : 'jpg';
    const storageKey = `${assetId}.${ext}`;
    const ttl = Number(process.env.EVIDENCE_SIGNED_URL_TTL_SECONDS || 300);
    const expiresAtUnix = Math.floor(Date.now() / 1000) + ttl;
    const signature = signEvidenceUploadToken({
      assetId,
      userId: auth.id,
      expiresAtUnix,
    });

    await db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO evidence_assets (
           id, uploader_user_id, tournament_id, match_id, storage_key, mime_type, byte_size, scan_status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')`,
        [
          assetId,
          auth.id,
          body.tournamentId ?? null,
          body.matchId ?? null,
          storageKey,
          body.mimeType,
          body.byteSize,
        ],
      );
      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'evidence.upload_signed',
        entityType: 'evidence_asset',
        entityId: assetId,
      });
    });

    return reply.status(201).send({
      assetId,
      uploadUrl: `/api/v1/evidence/${assetId}/upload?expires=${expiresAtUnix}&sig=${encodeURIComponent(signature)}`,
      expiresAtUnix,
      storageKey,
    });
  });

  app.put('/api/v1/evidence/:assetId/upload', async (req) => {
    const auth = requireAuth(req);
    const { assetId } = req.params as { assetId: string };
    const query = (req.query ?? {}) as { expires?: string; sig?: string };
    const expiresAtUnix = Number(query.expires ?? 0);
    const signature = query.sig ?? '';

    if (
      !verifyEvidenceUploadToken({
        assetId,
        userId: auth.id,
        expiresAtUnix,
        signature,
      })
    ) {
      throw new AppError(403, 'INVALID_UPLOAD_SIGNATURE', 'Signed upload URL is invalid or expired');
    }

    const body = parseBody(UploadPayloadSchema, req.body);
    const assetRes = await db.query<{
      id: string;
      uploader_user_id: string;
      storage_key: string;
    }>('SELECT id, uploader_user_id, storage_key FROM evidence_assets WHERE id = $1', [
      assetId,
    ]);
    const asset = assetRes.rows[0];
    if (!asset || asset.uploader_user_id !== auth.id) {
      throw new AppError(404, 'ASSET_NOT_FOUND', 'Evidence asset not found');
    }

    const buffer = Buffer.from(body.base64Content, 'base64');
    if (buffer.length === 0 || buffer.length > 10 * 1024 * 1024) {
      throw new AppError(400, 'INVALID_FILE_SIZE', 'Evidence upload must be between 1B and 10MB');
    }

    const dir = path.resolve(process.env.EVIDENCE_LOCAL_DIR ?? './data/evidence');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, path.basename(asset.storage_key)), buffer);

    await db.transaction(async (tx) => {
      await tx.query(
        'UPDATE evidence_assets SET uploaded_at = NOW(), byte_size = $1 WHERE id = $2',
        [buffer.length, assetId],
      );
      await enqueueOutboxEvent(tx, {
        eventType: 'evidence.scan',
        aggregateType: 'evidence_asset',
        aggregateId: assetId,
        payload: { assetId, storageKey: asset.storage_key },
      });
    });

    return { ok: true, assetId, scanStatus: 'pending' };
  });

  app.get('/api/v1/evidence/:assetId', async (req) => {
    const auth = requireAuth(req);
    const { assetId } = req.params as { assetId: string };

    const res = await db.query(
      'SELECT * FROM evidence_assets WHERE id = $1',
      [assetId],
    );
    const asset = res.rows[0] as {
      id: string;
      uploader_user_id: string;
      tournament_id: string | null;
      mime_type: string;
      byte_size: number;
      scan_status: string;
      uploaded_at: string | null;
    } | undefined;
    if (!asset) {
      throw new AppError(404, 'ASSET_NOT_FOUND', 'Evidence asset not found');
    }

    const isStaff = auth.role === 'admin' || auth.role === 'moderator';
    if (!isStaff && asset.uploader_user_id !== auth.id) {
      if (asset.tournament_id) {
        const participant = await db.query(
          `SELECT 1 FROM entry_members WHERE tournament_id = $1 AND user_id = $2
           UNION ALL
           SELECT 1 FROM tournaments t JOIN host_profiles hp ON hp.id = t.host_id WHERE t.id = $1 AND hp.user_id = $2`,
          [asset.tournament_id, auth.id],
        );
        if (participant.rows.length === 0) {
          throw new AppError(403, 'FORBIDDEN', 'You do not have permission to view this evidence');
        }
      } else {
        throw new AppError(403, 'FORBIDDEN', 'You do not have permission to view this evidence');
      }
    }

    return { asset };
  });
}
