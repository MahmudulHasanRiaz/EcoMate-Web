import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Meta webhook authenticity (Messenger / Instagram / WhatsApp Cloud):
 * header `X-Hub-Signature-256: sha256=<hex HMAC-SHA256(raw body,
 * app secret)>`. Meta signs the exact bytes it sent (escaped-unicode
 * form), so verification MUST run over the captured raw body, never a
 * re-serialised parsed object. Fail-closed: no secret, no raw body or
 * a malformed header all return false.
 */
export function verifyMetaSignature(
  rawBody: Buffer | string | undefined | null,
  appSecret: string | null | undefined,
  signatureHeader: string | string[] | undefined | null,
): boolean {
  if (!appSecret || rawBody === undefined || rawBody === null) return false;
  const header = Array.isArray(signatureHeader)
    ? signatureHeader[0]
    : signatureHeader;
  if (!header || !header.startsWith('sha256=')) return false;
  const provided = header.slice('sha256='.length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(provided)) return false;
  const raw = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
  if (raw.length === 0) return false;
  const expected = createHmac('sha256', appSecret).update(raw).digest('hex');
  return timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

/** Constant-time compare for the hub.verify_token handshake. */
export function verifyHubToken(
  expected: string | null | undefined,
  provided: string | undefined | null,
): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
