import axios from "axios";
import { authClient } from "./better-auth-client";

function getBaseUrl(): string {
  if (typeof window !== "undefined" && !window.location.hostname.includes("localhost")) {
    return "/api";
  }
  return process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api";
}

const apiClient = axios.create({
  baseURL: getBaseUrl(),
  withCredentials: true,
  timeout: 15000,
  headers: { "Content-Type": "application/json" },
});

/**
 * Phase 3: Better Auth session cookie is the credential. A legacy
 * localStorage token is still sent while one exists (dual-acceptance
 * window — existing customers are never force-logged-out on deploy),
 * but nothing new is ever written to localStorage. Guest checkout is
 * untouched: public endpoints simply go out without credentials.
 */
apiClient.interceptors.request.use((config) => {
  if (typeof window !== "undefined") {
    const token = localStorage.getItem("token");
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  if (config.data instanceof FormData) {
    if (config.headers) {
      delete config.headers["Content-Type"];
      delete config.headers["content-type"];
    }
  }
  return config;
});

let recoveryPromise: Promise<boolean> | null = null;

async function recoverSession(): Promise<boolean> {
  if (!recoveryPromise) {
    recoveryPromise = (async () => {
      // 1. BA session still valid? (cookie cache lapse / restart).
      // Bounded: a hung get-session must not stall the legacy fallback.
      try {
        const { data } = await Promise.race([
          authClient.getSession(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("get-session timeout")), 4000),
          ),
        ]);
        if (data?.session) return true;
      } catch { /* fall through */ }
      // 2. Dual-acceptance: legacy refresh cookie, only for token holders.
      if (typeof window !== "undefined" && localStorage.getItem("token")) {
        try {
          const { data } = await axios.post(
            `${apiClient.defaults.baseURL}/auth/refresh`,
            {},
            { withCredentials: true },
          );
          if (data.accessToken) {
            localStorage.setItem("token", data.accessToken);
            window.dispatchEvent(
              new CustomEvent("auth:token-refreshed", { detail: data.user }),
            );
            return true;
          }
        } catch { /* fall through */ }
      }
      return false;
    })().finally(() => {
      recoveryPromise = null;
    });
  }
  return recoveryPromise;
}

apiClient.interceptors.response.use(
  (res) => res,
  async (error) => {
    const req = error.config;
    const url: string = req?.url ?? "";
    const isAuthPath =
      url.includes("/auth/refresh") ||
      url.includes("/auth/login") ||
      url.includes("/auth/login-methods") ||
      url.includes("/auth/providers");
    if (error.response?.status === 401 && req && !req._retry && !isAuthPath) {
      req._retry = true;
      if (await recoverSession()) {
        const token =
          typeof window !== "undefined" ? localStorage.getItem("token") : null;
        req.headers = {
          ...req.headers,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        };
        return apiClient(req);
      }
      if (typeof window !== "undefined") {
        localStorage.removeItem("token");
        window.dispatchEvent(new Event("auth:logout"));
      }
    }
    return Promise.reject(error);
  },
);

export default apiClient;
