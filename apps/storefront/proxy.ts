import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Apply strict CSP only to landing pages.
  // Custom code runs in an opaque-origin sandboxed iframe
  // (components/landing/CustomRenderer.tsx, lib/landing-sandbox.ts) —
  // isolation is the control, and the srcDoc document adds its own
  // stricter CSP (connect-src 'none', form-action 'none'). This parent
  // CSP is defense-in-depth and is inherited by the srcDoc document,
  // so it must stay compatible: inline script/style for Next + the
  // sandbox bridge/custom code, https images/fonts, YouTube embeds.
  // No 'unsafe-eval', no Tailwind CDN, no http: subresources.
  if (pathname.startsWith("/landing/")) {
    const isDev = process.env.NODE_ENV !== "production";
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://fonts.cdnfonts.com",
      "img-src 'self' data: blob: https:",
      "media-src 'self' data: blob: https:",
      "worker-src 'none'",
      "manifest-src 'self'",
      "frame-ancestors 'none'",
      "font-src 'self' data: https://fonts.gstatic.com https://fonts.cdnfonts.com",
      `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
      "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; ");

    const requestHeaders = new Headers(request.headers);
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    response.headers.set("Content-Security-Policy", csp);
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("X-Frame-Options", "DENY");
    response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    response.headers.set("x-is-landing", "true");

    return response;
  }

  return NextResponse.next();
}

export const config = {
  matcher: "/landing/:path*",
};
