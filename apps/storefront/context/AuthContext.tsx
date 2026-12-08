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

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (data: {
    firstName: string;
    lastName: string;
    username: string;
    email: string;
    phoneNumber: string;
    password: string;
  }) => Promise<void>;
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
        const token = localStorage.getItem("token");
        if (token) {
          const user = await authApi.getMe();
          if (mountedRef.current) setUser(user);
        } else {
          // Better Auth (social) sessions live in a cookie, not in
          // localStorage: a returning social user has no JWT token, so
          // ask Better Auth first. getMe() works on the BA path too —
          // the dual-mode guard accepts the BA session and auto-creates
          // the profile for a fresh social sign-up. Without this check
          // a social user would look logged out on every return visit.
          // Any failure here just means "not signed in".
          const { data: session } = await authClient
            .getSession()
            .catch(() => ({ data: null }));
          if (session) {
            const user = await authApi.getMe();
            if (mountedRef.current) setUser(user);
          }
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

  useEffect(() => {
    const handler = (e: CustomEvent) => {
      if (e.detail) setUser(e.detail);
    };
    window.addEventListener("auth:token-refreshed", handler as EventListener);
    return () =>
      window.removeEventListener("auth:token-refreshed", handler as EventListener);
  }, []);

  const login = async (email: string, password: string) => {
    const res = await authApi.login(email, password);
    localStorage.setItem("token", res.accessToken);
    setUser(res.user);
  };

  const register = async (data: {
    firstName: string;
    lastName: string;
    username: string;
    email: string;
    phoneNumber: string;
    password: string;
  }) => {
    const res = await authApi.register(data);
    localStorage.setItem("token", res.accessToken);
    setUser(res.user);
  };

  const logout = async () => {
    await authApi.logout();
    localStorage.removeItem("token");
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{ user, loading, login, register, logout, refreshUser }}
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
