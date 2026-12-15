import { SignJWT, jwtVerify } from 'jose';
import { createHash } from 'crypto';
import { getDb } from '../db/connection';
import { authSessions } from '../db/schema';
import { eq, or, lt } from 'drizzle-orm';

const JWT_SECRET = process.env.JWT_SECRET || (process.env.TEST_MODE === 'true' ? 'test-secret-do-not-use-in-production' : '');

if (!JWT_SECRET) {
  throw new Error('JWT_SECRET environment variable is required in production. Set it to a strong random string.');
}
const JWT_EXPIRY = '24h';
const SESSION_DURATION_MS = 24 * 60 * 60 * 1000;

export interface JwtPayload {
  userId: string;
  telegramUserId: string;
  role: string;
  sessionId: string;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function createJwtSession(
  userId: string,
  telegramUserId: string,
  role: string
): Promise<{ token: string; sessionId: string }> {
  const secret = new TextEncoder().encode(JWT_SECRET);
  const sessionId = `${userId}_${Date.now()}`;

  const token = await new SignJWT({
    userId,
    telegramUserId,
    role,
    sessionId,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(JWT_EXPIRY)
    .sign(secret);

  // Store session in DB
  const db = getDb();
  await db
    .insert(authSessions)
    .values({
      id: sessionId,
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + SESSION_DURATION_MS).toISOString(),
    })
    .catch(() => {
      // Session already exists or DB error — ignore for now
    });

  return { token, sessionId };
}

export async function verifyJwt(token: string): Promise<JwtPayload | null> {
  try {
    const secret = new TextEncoder().encode(JWT_SECRET);
    const { payload } = await jwtVerify(token, secret);

    const userId = payload.userId as string;
    const telegramUserId = payload.telegramUserId as string;
    const role = payload.role as string;
    const sessionId = payload.sessionId as string;

    if (!userId || !sessionId) return null;

    // Check session is not revoked
    const db = getDb();
    const [session] = await db
      .select({ expiresAt: authSessions.expiresAt })
      .from(authSessions)
      .where(eq(authSessions.id, sessionId));

    if (!session) return null; // Session revoked
    if (new Date(session.expiresAt) < new Date()) return null; // Expired

    return { userId, telegramUserId, role, sessionId };
  } catch {
    return null;
  }
}

export async function revokeSession(sessionId: string): Promise<void> {
  const db = getDb();
  await db.delete(authSessions).where(eq(authSessions.id, sessionId)).catch(() => {});
}

export async function cleanupExpiredSessions(): Promise<number> {
  const db = getDb();
  const now = new Date().toISOString();
  await db
    .delete(authSessions)
    .where(lt(authSessions.expiresAt, now))
    .catch(() => {});
  return 0;
}
