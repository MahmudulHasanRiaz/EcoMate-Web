-- Landing custom-code sandbox (Phase 4 P4): operator JavaScript for
-- custom landing pages, rendered only inside the opaque-origin
-- sandboxed iframe. Additive nullable column; existing rows (template
-- and custom HTML/CSS) are untouched and keep serving as before.
ALTER TABLE "LandingPage" ADD COLUMN IF NOT EXISTS "customJs" TEXT;
