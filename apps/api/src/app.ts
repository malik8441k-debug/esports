import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type { DbClient } from './db/client.js';
import { resolveAuthUser } from './http/auth.js';
import { AppError } from './http/errors.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerCommunityRoutes } from './routes/community.js';
import { registerEvidenceRoutes } from './routes/evidence.js';
import { registerGameRoutes } from './routes/games.js';
import { registerHostRoutes } from './routes/hosts.js';
import { registerTeamRoutes } from './routes/teams.js';
import { registerTournamentRoutes } from './routes/tournaments.js';

export async function buildApp(options: {
  db: DbClient;
  logger?: boolean;
}) {
  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 16 * 1024 * 1024, // accommodates signed evidence uploads up to 10MB base64
  });

  await app.register(helmet);
  await app.register(cors, {
    origin: true,
    credentials: true,
  });
  await app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
  });

  app.decorateRequest('authUser', null);

  app.addHook('onRequest', async (req) => {
    req.authUser = await resolveAuthUser(req, options.db);
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
        },
      });
    }

    const pgErr = err as { code?: string; statusCode?: number; message?: string };
    if (pgErr.code === '23505') {
      return reply.status(409).send({
        error: {
          code: 'CONFLICT',
          message: 'Operation violates a uniqueness constraint',
        },
      });
    }
    if (pgErr.statusCode && pgErr.statusCode >= 400 && pgErr.statusCode < 500) {
      return reply.status(pgErr.statusCode).send({
        error: {
          code: 'BAD_REQUEST',
          message: pgErr.message ?? 'Invalid request',
        },
      });
    }

    app.log.error(err);
    return reply.status(500).send({
      error: {
        code: 'INTERNAL_ERROR',
        message:
          process.env.NODE_ENV === 'production'
            ? 'Internal server error'
            : pgErr.message || 'Internal server error',
      },
    });
  });

  app.get('/health', async () => {
    await options.db.query('SELECT 1');
    return {
      ok: true,
      service: 'khelsetu-api',
      dbKind: options.db.kind,
      timestamp: new Date().toISOString(),
    };
  });

  await registerAuthRoutes(app, options.db);
  await registerGameRoutes(app, options.db);
  await registerTeamRoutes(app, options.db);
  await registerHostRoutes(app, options.db);
  await registerTournamentRoutes(app, options.db);
  await registerEvidenceRoutes(app, options.db);
  await registerCommunityRoutes(app, options.db);
  await registerAdminRoutes(app, options.db);

  return app;
}
