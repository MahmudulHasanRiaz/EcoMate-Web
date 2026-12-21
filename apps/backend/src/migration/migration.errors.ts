import { HttpException } from '@nestjs/common';

/** Error envelope + codes per SPEC §16. */
export class MigrationError extends HttpException {
  constructor(
    readonly code: string,
    message: string,
    status = 400,
    readonly retryable = false,
    details?: Record<string, unknown>,
  ) {
    super({ error: { code, message, retryable, details: details ?? {} } }, status);
    this.message = message;
  }
}

export const migError = {
  flagLocked: () =>
    new MigrationError(
      'MIG_E_FLAG_LOCKED',
      'Migration is locked for this licence. Request an unlock from your provider.',
      403,
    ),
  forbiddenRole: (message = 'Only the Super Admin may run migration, with password confirmation.') =>
    new MigrationError('MIG_E_FORBIDDEN_ROLE', message, 403),
  codeInvalid: () =>
    new MigrationError('MIG_E_CODE_INVALID', 'Invalid migration code.', 401),
  codeExpired: () =>
    new MigrationError(
      'MIG_E_CODE_EXPIRED',
      'This migration session has expired. Create or extend a session on the source.',
      410,
    ),
  alreadyClaimed: () =>
    new MigrationError(
      'MIG_E_ALREADY_CLAIMED',
      'This migration code has already been claimed by a target store.',
      409,
    ),
  sessionRevoked: () =>
    new MigrationError(
      'MIG_E_SESSION_REVOKED',
      'This migration session was revoked on the source.',
      410,
    ),
  sessionState: (message: string) =>
    new MigrationError('MIG_E_SESSION_STATE', message, 409, true),
  schemaIncompatible: (detail: string, details?: Record<string, unknown>) =>
    new MigrationError(
      'MIG_E_SCHEMA_INCOMPATIBLE',
      `Schema incompatible: ${detail}`,
      422,
      false,
      details,
    ),
  signatureInvalid: (message = 'Package signature or fingerprint verification failed.') =>
    new MigrationError('MIG_E_SIGNATURE_INVALID', message, 422),
  passphraseInvalid: () =>
    new MigrationError(
      'MIG_E_PASSPHRASE_INVALID',
      'Passphrase does not unlock this package.',
      401,
      true,
    ),
  passphraseWeak: () =>
    new MigrationError(
      'MIG_E_PASSPHRASE_INVALID',
      'Passphrase must be at least 12 characters.',
      422,
    ),
  chunkConflict: () =>
    new MigrationError(
      'MIG_E_CHUNK_CONFLICT',
      'Different bytes were already received for this chunk index.',
      409,
    ),
  chunkHash: () =>
    new MigrationError(
      'MIG_E_CHUNK_HASH_MISMATCH',
      'Chunk SHA-256 does not match X-Chunk-SHA256 header.',
      422,
      true,
    ),
  frameCorrupt: (message = 'Frame authentication failed; re-fetch the frame.') =>
    new MigrationError('MIG_E_FRAME_CORRUPT', message, 422, true),
  secretUnreadable: (category: string) =>
    new MigrationError(
      'MIG_E_SECRET_UNREADABLE',
      `A stored secret (${category}) cannot be decrypted on the source. Fix the source encryption key or explicitly exclude that secret.`,
      422,
      false,
      { category },
    ),
  unsafePath: (path: string) =>
    new MigrationError(
      'MIG_E_UNSAFE_PATH',
      `Unsafe media path in package: ${path}`,
      422,
    ),
  verifyMismatch: (message: string) =>
    new MigrationError('MIG_E_VERIFY_MISMATCH', message, 422),
  cutoverTimeout: () =>
    new MigrationError(
      'MIG_E_CUTOVER_TIMEOUT',
      'Cutover freeze timed out; the source has been unfrozen.',
      504,
      true,
    ),
  sourceUnreachable: (message: string) =>
    new MigrationError('MIG_E_SOURCE_UNREACHABLE', message, 502, true),
  rateLimited: () =>
    new MigrationError(
      'MIG_E_RATE_LIMITED',
      'Too many claim attempts. Wait and try again.',
      429,
      true,
    ),
  notFound: (what = 'Migration session') =>
    new MigrationError('MIG_E_NOT_FOUND', `${what} not found.`, 404),
  validity: () =>
    new MigrationError(
      'MIG_E_SESSION_STATE',
      'validity_hours must be one of 1, 6, 12, 24, 72.',
      422,
    ),
  packageInvalid: (message: string) =>
    new MigrationError('MIG_E_PACKAGE_INVALID', message, 422),
};
