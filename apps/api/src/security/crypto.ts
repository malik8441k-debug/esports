import crypto from 'node:crypto';

const DEFAULT_DEV_JWT_SECRET = 'local-dev-only-change-before-staging-32chars';

export function getJwtSecret(): string {
  const secret = process.env.API_JWT_SECRET || process.env.SUPABASE_JWT_SECRET;
  if (secret && secret.trim().length >= 16) {
    return secret;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('API_JWT_SECRET must be set in production');
  }
  return DEFAULT_DEV_JWT_SECRET;
}

export function getEvidenceSigningSecret(): string {
  const secret = process.env.EVIDENCE_SIGNING_SECRET;
  if (secret && secret.trim().length >= 16) {
    return secret;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('EVIDENCE_SIGNING_SECRET must be set in production');
  }
  return 'local-dev-evidence-signing-secret-32chars';
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export interface AccessTokenPayload {
  sub: string;
  role: 'player' | 'host' | 'moderator' | 'admin';
  region: string;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function signJwt(
  payload: Omit<AccessTokenPayload, 'iat' | 'exp'>,
  ttlSeconds = Number(process.env.API_ACCESS_TOKEN_TTL_SECONDS || 900),
): string {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: AccessTokenPayload = {
    ...payload,
    iat: now,
    exp: now + ttlSeconds,
  };
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(fullPayload));
  const signature = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${signature}`;
}

export function verifyJwt(token: string): AccessTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`${header}.${body}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(base64UrlDecode(body)) as AccessTokenPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!decoded.sub || typeof decoded.exp !== 'number' || decoded.exp < now) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function signEvidenceUploadToken(params: {
  assetId: string;
  userId: string;
  expiresAtUnix: number;
}): string {
  const data = `${params.assetId}:${params.userId}:${params.expiresAtUnix}`;
  return crypto
    .createHmac('sha256', getEvidenceSigningSecret())
    .update(data)
    .digest('base64url');
}

export function verifyEvidenceUploadToken(params: {
  assetId: string;
  userId: string;
  expiresAtUnix: number;
  signature: string;
}): boolean {
  const now = Math.floor(Date.now() / 1000);
  if (params.expiresAtUnix < now) return false;
  const expected = signEvidenceUploadToken({
    assetId: params.assetId,
    userId: params.userId,
    expiresAtUnix: params.expiresAtUnix,
  });
  const a = Buffer.from(params.signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
