import apiClient from "../api-client";
import type { User } from "../types";

export interface AuthResponse {
  accessToken: string;
  user: User;
}

export async function login(
  email: string,
  password: string,
): Promise<AuthResponse> {
  const { data } = await apiClient.post("/auth/login", { email, password });
  return data;
}

export async function register(data: {
  firstName: string;
  lastName: string;
  username: string;
  email: string;
  phoneNumber: string;
  password: string;
}): Promise<AuthResponse> {
  const { data: res } = await apiClient.post("/auth/register", data);
  return res;
}

export async function getMe(): Promise<User> {
  const { data } = await apiClient.get("/auth/me");
  return data;
}

export async function logout(): Promise<void> {
  await apiClient.post("/auth/logout");
}

export async function refreshToken(): Promise<AuthResponse> {
  const { data } = await apiClient.post("/auth/refresh");
  return data;
}

export async function updateProfile(data: {
  firstName?: string;
  lastName?: string;
  email?: string;
  phoneNumber?: string;
}): Promise<User> {
  const { data: res } = await apiClient.put("/auth/me", data);
  return res;
}

export type SocialProviderId = "google" | "github" | "facebook";

export interface EnabledSocialProvider {
  id: SocialProviderId;
  label: string;
}

/**
 * Social providers the login widget may offer (GET /auth/providers).
 * The backend resolves this with the same module the Better Auth handler
 * uses, so a provider appears here only when it is enabled AND has valid
 * credentials (Admin Settings row, or AUTH_* env when no row exists).
 * Ids + labels only — never credentials.
 */
export async function getEnabledProviders(): Promise<EnabledSocialProvider[]> {
  const { data } =
    await apiClient.get<EnabledSocialProvider[]>("/auth/providers");
  return data;
}
