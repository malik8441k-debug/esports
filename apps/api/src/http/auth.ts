import type { FastifyRequest } from 'fastify';
import type { UserRole } from '@khelsetu/shared';
import type { DbClient } from '../db/client.js';
import { verifyJwt } from '../security/crypto.js';
import { AppError } from './errors.js';

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  regionCode: string;
  accountStatus: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser: AuthUser | null;
  }
}

export async function resolveAuthUser(
  req: FastifyRequest,
  db: DbClient,
): Promise<AuthUser | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;

  const claims = verifyJwt(token);
  if (!claims) {
    throw new AppError(401, 'INVALID_TOKEN', 'Access token is invalid or expired');
  }

  const res = await db.query<{
    id: string;
    email: string;
    role: UserRole;
    region_code: string;
    account_status: string;
  }>(
    `SELECT id, email, role, region_code, account_status
     FROM users
     WHERE id = $1`,
    [claims.sub],
  );

  const row = res.rows[0];
  if (!row) {
    throw new AppError(401, 'ACCOUNT_NOT_FOUND', 'User account does not exist');
  }
  if (row.account_status !== 'active') {
    throw new AppError(
      403,
      'ACCOUNT_RESTRICTED',
      `Account is currently ${row.account_status}`,
    );
  }

  return {
    id: row.id,
    email: row.email,
    role: row.role,
    regionCode: row.region_code,
    accountStatus: row.account_status,
  };
}

export function requireAuth(req: FastifyRequest): AuthUser {
  if (!req.authUser) {
    throw new AppError(401, 'AUTH_REQUIRED', 'Authentication is required');
  }
  return req.authUser;
}

export function requireRole(req: FastifyRequest, ...roles: UserRole[]): AuthUser {
  const user = requireAuth(req);
  if (!roles.includes(user.role)) {
    throw new AppError(
      403,
      'FORBIDDEN',
      `Requires one of roles: ${roles.join(', ')}`,
    );
  }
  return user;
}
