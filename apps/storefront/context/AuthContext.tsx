"use client";

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  type ReactNode,
} from "react";
import type { User } from "@/lib/types";
import * as authApi from "@/lib/api/auth";
import { authClient } from "@/lib/better-auth-client";

export interface SignInOutcome {
  twoFactorRequired: boolean;
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<SignInOutcome>;
  register: (data: {
    firstName: string;
    lastName: string;
    username: string;
    email: string;
    phoneNumber: string;
    password: string;
  }) => Promise<SignInOutcome>;
  /** OTP options — only call when login-methods enables them. */
  sendEmailOtp: (email: string) => Promise<void>;
  loginWithEmailOtp: (email: string, otp: string) => Promise<SignInOutcome>;
  sendPhoneOtp: (phoneNumber: string) => Promise<void>;
  loginWithPhoneOtp: (phoneNumber: string, code: string) => Promise<SignInOutcome>;
  verifyTwoFactor: (
    code: string,
    options?: { backupCode?: boolean; trustDevice?: boolean },
  ) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  // The session checks below are fire-and-forget async work: they can still
  // be pending when this provider unmounts. In tests the component is
  // unmounted by RTL cleanup and the jsdom environment is torn down right
  // after the file, so a setState after that point throws
  // `ReferenceError: window is not defined` inside React's dispatchSetState
  // and surfaces as an unhandled rejection that fails the Vitest run even
  // though every test passes. Never setState after unmount.
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const u = await authApi.getMe();
      if (mountedRef.current) setUser(u);
    } catch {
      if (mountedRef.current) setUser(null);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        // Better Auth only: the BA session cookie (password/OTP/social
        // sign-ins) is the sole credential. Any pre-cutover legacy
        // token is purged, never used.
        localStorage.removeItem("token");
        const { data: session } = await authClient
          .getSession()
          .catch(() => ({ data: null }));
        if (session) {
          const u = await authApi.getMe();
          if (mountedRef.current) setUser(u);
        }
      } catch {
        if (mountedRef.current) setUser(null);
      } finally {
        if (mountedRef.current) setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    const handleLogout = () => {
      setUser(null);
    };
    window.addEventListener("auth:logout", handleLogout);
    return () => window.removeEventListener("auth:logout", handleLogout);
  }, []);

  const applyResult = (result: authApi.SignInResult): SignInOutcome => {
    if (result.user) {
      setUser(result.user);
      // BA cookie is the session now — no localStorage token.
      localStorage.removeItem("token");
    }
    return { twoFactorRequired: result.twoFactorRequired };
  };

  const login = async (email: string, password: string) =>
    applyResult(await authApi.login(email, password));

  const register = async (data: {
    firstName: string;
    lastName: string;
    username: string;
    email: string;
    phoneNumber: string;
    password: string;
  }) => applyResult(await authApi.register(data));

  const loginWithEmailOtp = async (email: string, otp: string) =>
    applyResult(await authApi.loginWithEmailOtp(email, otp));

  const loginWithPhoneOtp = async (phoneNumber: string, code: string) =>
    applyResult(await authApi.loginWithPhoneOtp(phoneNumber, code));

  const verifyTwoFactor = async (
    code: string,
    options?: { backupCode?: boolean; trustDevice?: boolean },
  ) => {
    const u = await authApi.verifyTwoFactor(code, options);
    setUser(u);
    localStorage.removeItem("token");
  };

  const logout = async () => {
    await authApi.logout();
    localStorage.removeItem("token");
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        register,
        sendEmailOtp: authApi.sendEmailOtp,
        loginWithEmailOtp,
        sendPhoneOtp: authApi.sendPhoneOtp,
        loginWithPhoneOtp,
        verifyTwoFactor,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
