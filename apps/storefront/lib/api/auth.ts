import apiClient from "../api-client";
import type { User } from "../types";
import { authClient } from "../better-auth-client";
import { fetchLoginMethods, normalizeBdPhone, type LoginMethods } from "../login-methods";

export type { LoginMethods };
export { fetchLoginMethods as getLoginMethods };

/**
 * Phase 3: email/password sign-in and registration go through Better
 * Auth; no access token is returned or stored (httpOnly BA session
 * cookie). The profile always comes from GET /auth/me (dual-mode
 * guard), so role/permissions/profile fields stay backend-owned.
 * `twoFactorRequired` means the caller must collect a TOTP/backup
 * code and call verifyTwoFactor() to finish signing in.
 */
export interface SignInResult {
  user: User | null;
  twoFactorRequired: boolean;
}

function baError(error: { message?: string; status?: number } | null, fallback: string): Error {
  if (error?.status === 429) return new Error("Too many attempts. Please wait and try again.");
  return new Error(error?.message || fallback);
}

export async function login(email: string, password: string): Promise<SignInResult> {
  const { data, error } = await authClient.signIn.email({ email, password });
  if (error) throw baError(error, "Invalid email or password.");
  if ((data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) {
    return { user: null, twoFactorRequired: true };
  }
  return { user: await getMe(), twoFactorRequired: false };
}

export async function register(data: {
  firstName: string;
  lastName: string;
  username: string;
  email: string;
  phoneNumber: string;
  password: string;
}): Promise<SignInResult> {
  const { error } = await authClient.signUp.email({
    email: data.email,
    password: data.password,
    name: `${data.firstName} ${data.lastName}`.trim(),
  });
  if (error) throw baError(error, "Registration failed. Please try again.");
  // Profile fields BA does not own (username/phone) are completed via
  // the existing profile endpoint; the guard auto-creates the profile
  // on first /auth/me, same as social sign-up.
  const user = await getMe();
  try {
    return {
      user: await updateProfile({
        firstName: data.firstName,
        lastName: data.lastName,
        username: data.username,
        phoneNumber: data.phoneNumber,
      }),
      twoFactorRequired: false,
    };
  } catch {
    return { user, twoFactorRequired: false };
  }
}

/** Email OTP sign-in (only offered when login-methods enables it). */
export async function sendEmailOtp(email: string): Promise<void> {
  const { error } = await authClient.emailOtp.sendVerificationOtp({
    email,
    type: "sign-in",
  });
  if (error) throw baError(error, "Could not send the code. Please try again.");
}

export async function loginWithEmailOtp(email: string, otp: string): Promise<SignInResult> {
  const { data, error } = await authClient.signIn.emailOtp({ email, otp });
  if (error) throw baError(error, "Invalid or expired code.");
  if ((data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) {
    return { user: null, twoFactorRequired: true };
  }
  return { user: await getMe(), twoFactorRequired: false };
}

/** Phone OTP sign-in (only offered when login-methods enables it). */
export async function sendPhoneOtp(phoneNumber: string): Promise<void> {
  const { error } = await authClient.phoneNumber.sendOtp({ phoneNumber: normalizeBdPhone(phoneNumber) });
  if (error) throw baError(error, "Could not send the code. Please try again.");
}

export async function loginWithPhoneOtp(phoneNumber: string, code: string): Promise<SignInResult> {
  const { data, error } = await authClient.phoneNumber.verify({ phoneNumber: normalizeBdPhone(phoneNumber), code });
  if (error) throw baError(error, "Invalid or expired code.");
  if ((data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) {
    return { user: null, twoFactorRequired: true };
  }
  return { user: await getMe(), twoFactorRequired: false };
}

/** Finish a sign-in that BA paused for two-factor verification. */
export async function verifyTwoFactor(
  code: string,
  options: { backupCode?: boolean; trustDevice?: boolean } = {},
): Promise<User> {
  const { error } = options.backupCode
    ? await authClient.twoFactor.verifyBackupCode({ code, trustDevice: options.trustDevice })
    : await authClient.twoFactor.verifyTotp({ code, trustDevice: options.trustDevice });
  if (error) throw baError(error, "Invalid code. Please try again.");
  return getMe();
}

/** Password change via Better Auth (revokes other sessions). */
export async function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const { error } = await authClient.changePassword({
    currentPassword,
    newPassword,
    revokeOtherSessions: true,
  });
  if (error) throw baError(error, "Could not change your password.");
}

export async function getMe(): Promise<User> {
  const { data } = await apiClient.get("/auth/me");
  return data?.user || data;
}

export async function logout(): Promise<void> {
  // Revoke the BA session server-side; best-effort legacy logout for
  // dual-acceptance tokens minted before the cutover.
  await authClient.signOut().catch(() => {});
  await apiClient.post("/auth/logout").catch(() => {});
}

export async function updateProfile(data: {
  firstName?: string;
  lastName?: string;
  username?: string;
  email?: string;
  phoneNumber?: string;
}): Promise<User> {
  const { data: res } = await apiClient.put("/auth/me", data);
  return res?.user || res;
}

export type SocialProviderId = "google" | "github" | "facebook";

export interface EnabledSocialProvider {
  id: SocialProviderId;
  label: string;
}

/**
 * Social providers the login widget may offer (GET /auth/providers).
 * Unchanged from head: ids + labels only, never credentials.
 */
export async function getEnabledProviders(): Promise<EnabledSocialProvider[]> {
  const { data } =
    await apiClient.get<EnabledSocialProvider[]>("/auth/providers");
  return data;
}
