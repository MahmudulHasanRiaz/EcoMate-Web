// Shared AES-256-GCM secret encryption for Admin Settings OAuth credentials.
//
// Extracted verbatim from AuthSettingsService (apps/backend/src/auth-settings/
// auth-settings.service.ts at head 93c169ad) so the Better Auth social-provider
// resolver (apps/backend/src/better-auth/social-providers.ts) decrypts with
// exactly the same algorithm, key derivation and wire format
// (`iv:authTag:ciphertext`, hex) — without going through Nest DI, which the
// module-level Better Auth config cannot use.
//
// Behaviour preserved: `decryptAuthSecret` returns its input unchanged when
// decryption fails (e.g. a value stored before encryption existed), exactly
// as the service's private `decrypt` did.
import * as crypto from 'crypto';

const ALGORITHM = 'aes-256-gcm';

function getEncryptionKey(): Buffer {
  const key =
    process.env.ENCRYPTION_KEY || 'default-dev-key-change-in-production-1234';
  return crypto.scryptSync(key, 'salt', 32);
}

export function encryptAuthSecret(text: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  return `${iv.toString('hex')}:${authTag}:${encrypted}`;
}

export function decryptAuthSecret(encryptedText: string): string {
  try {
    const key = getEncryptionKey();
    const parts = encryptedText.split(':');
    const iv = Buffer.from(parts[0], 'hex');
    const authTag = Buffer.from(parts[1], 'hex');
    const encrypted = parts[2];
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);
    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch {
    return encryptedText;
  }
}
