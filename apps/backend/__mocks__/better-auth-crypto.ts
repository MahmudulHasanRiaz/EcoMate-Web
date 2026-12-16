// Jest mock for better-auth/crypto (mapped in apps/backend/package.json).
// Phase 3: password-compat imports verifyPassword as well as
// hashPassword, so the mock must export both. The hashPassword value
// is unchanged from the pre-Phase-3 mock (existing specs may rely on
// its exact shape).
export const hashPassword = jest.fn().mockResolvedValue('$2a$12$hashedpassword');
export const verifyPassword = jest.fn().mockResolvedValue(true);
