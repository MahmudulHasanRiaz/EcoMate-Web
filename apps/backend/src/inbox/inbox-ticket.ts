import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Stateless HMAC tokens for inbox realtime + website visitors (MT parity:
 * 60s signed socket ticket minted by an already-guarded HTTP endpoint, so
 * the gateway never has to understand admin cookies/JWT or visitor auth).
 *
 * Secret: INBOX_TOKEN_SECRET, falling back to JWT_SECRET (required in
 * production by main.ts). Rotating it invalidates visitor tokens (they
 * simply start a fresh session) and live socket tickets (60s).
 */
function secret(): string {
  return (
    process.env['INBOX_TOKEN_SECRET'] ||
    process.env['JWT_SECRET'] ||
    'inbox-dev-secret'
  );
}

function sign(payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', secret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verify<T>(token: string): T | null {
  if (!token || typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = createHmac('sha256', secret())
    .update(body)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (typeof payload.exp !== 'number' || payload.exp < Date.now()) {
      return null;
    }
    return payload as T;
  } catch {
    return null;
  }
}

export interface InboxSocketTicket {
  actor: 'admin' | 'visitor';
  userId?: string;
  conversationId?: string;
  exp: number;
}

/** 60s ticket; clients re-mint on reconnect via the auth callback. */
export function mintInboxSocketTicket(
  ticket: Omit<InboxSocketTicket, 'exp'>,
): string {
  return sign({ ...ticket, exp: Date.now() + 60_000 });
}

export function verifyInboxSocketTicket(
  token: string,
): InboxSocketTicket | null {
  const payload = verify<InboxSocketTicket>(token);
  if (!payload) return null;
  if (payload.actor === 'admin' && payload.userId) return payload;
  if (payload.actor === 'visitor' && payload.conversationId) return payload;
  return null;
}

export interface InboxVisitorToken {
  conversationId: string;
  visitorId: string;
  exp: number;
}

/** Long-lived (180d) website-visitor identity token. It only ever grants
 *  access to its own conversation — enforced on every website endpoint. */
export function mintInboxVisitorToken(
  conversationId: string,
  visitorId: string,
): string {
  return sign({
    conversationId,
    visitorId,
    exp: Date.now() + 180 * 24 * 60 * 60 * 1000,
  });
}

export function verifyInboxVisitorToken(
  token: string,
): InboxVisitorToken | null {
  const payload = verify<InboxVisitorToken>(token);
  if (!payload?.conversationId || !payload?.visitorId) return null;
  return payload;
}
