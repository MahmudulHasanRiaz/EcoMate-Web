FROM node:24.22.1-alpine AS builder
# nest build (tsc) OOMed at default ~2GB heap in CI #933; 4GB for build stage only
ENV NODE_OPTIONS=--max-old-space-size=4096
WORKDIR /app
COPY package*.json ./
COPY packages/ packages/
COPY apps/backend/package.json apps/backend/package.json
# npm ci (exact lockfile) instead of npm install: deterministic tree, no
# re-resolution. The old follow-up `npm install --package-lock=false
# --no-save @img/sharp-...` re-resolved the whole tree without the lockfile
# and could prune runtime deps (demo crash-loop 2026-12-16: backend died at
# boot with "Cannot find module 'better-auth/crypto'" although CI was green).
# Sharp's musl binaries already come from root optionalDependencies, which
# npm ci installs for this platform; no second install is needed.
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
# Fail the BUILD (not the deployed container) if a runtime-critical module
# is missing from the installed tree.
RUN node -e "require.resolve('better-auth/crypto'); require.resolve('better-auth'); require.resolve('@prisma/client'); require.resolve('socket.io'); require.resolve('@nestjs/websockets'); require.resolve('@nestjs/platform-socket.io'); console.log('[dockerfile] runtime deps resolve OK')"
RUN npx tsc -p packages/shared-types/tsconfig.json && \
    npx tsc -p packages/license-engine/tsconfig.json && \
    npx tsc -p packages/feature-flags/tsconfig.json
# Dereference workspace symlinks so Docker COPY produces real directories
RUN for pkg in license-engine feature-flags shared-types; do \
      target="node_modules/@ecomate/$pkg"; \
      [ -L "$target" ] && rm -rf "$target" && mkdir -p "$target" && \
      cp "packages/$pkg/package.json" "$target/" && \
      cp -r "packages/$pkg/dist" "$target/"; \
    done
COPY apps/backend apps/backend
WORKDIR /app/apps/backend
RUN npx prisma generate
RUN npm run build

FROM node:24.22.1-alpine AS obfuscator
ENV NODE_OPTIONS=--max-old-space-size=4096
WORKDIR /app
RUN --mount=type=cache,target=/root/.npm npm install -g javascript-obfuscator@^4.1.1
COPY --from=builder /app/apps/backend/dist ./dist
COPY apps/backend/obfuscator.config.json ./
RUN javascript-obfuscator dist/ \
    --output dist-obfuscated/ \
    --config obfuscator.config.json && \
    rm -rf dist && \
    mv dist-obfuscated dist
# Restore non-JS data files lost during obfuscation
COPY --from=builder /app/apps/backend/dist ./dist-base
RUN cp -r dist-base/feed/data/ dist/feed/data/ 2>/dev/null; rm -rf dist-base

FROM node:24.22.1-alpine AS runner
WORKDIR /app
RUN apk add --no-cache unzip postgresql-client && \
    addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nestjs
COPY --from=builder /app/node_modules ./node_modules
COPY --from=obfuscator /app/dist ./dist
COPY --from=builder /app/apps/backend/prisma ./prisma
# prisma/seed.ts imports the shared order-transition map from src (single
# source of truth with the runtime gate). tsx transpiles it on demand, so the
# one constants file must exist in the runtime image alongside prisma/.
COPY --from=builder /app/apps/backend/src/orders/order-transitions.ts ./src/orders/order-transitions.ts
COPY --from=builder /app/apps/backend/prisma.config.ts ./
COPY --from=builder /app/apps/backend/package.json ./
COPY --from=builder /app/apps/backend/public ./public
COPY apps/backend/startup.sh ./startup.sh
COPY apps/backend/scripts/resolve-failed-migrations.sh ./resolve-failed-migrations.sh
COPY apps/backend/scripts/reconcile-hr-base.sql ./reconcile-hr-base.sql
COPY apps/backend/scripts/fix-p2039.sql ./fix-p2039.sql
RUN mkdir -p /app/uploads /app/backup-storage/work /app/.cache /app/mobile-builds && \
    chown -R nestjs:nodejs /app/uploads /app/backup-storage /app/.cache /app/mobile-builds && \
    chmod +x startup.sh resolve-failed-migrations.sh && \
    chmod 644 reconcile-hr-base.sql fix-p2039.sql
COPY mobile-builds /app/mobile-builds/
RUN chown -R nestjs:nodejs /app/mobile-builds
# Verify the packaged runtime layout resolves the modules boot needs, from
# the same directory startup.sh runs node in. A missing module must fail
# this build, never crash-loop a deployed stack again.
RUN node -e "const m=require('better-auth/crypto'); if(typeof m.hashPassword!=='function') process.exit(1); require.resolve('better-auth'); require.resolve('@prisma/client'); require.resolve('socket.io'); require.resolve('@nestjs/websockets'); console.log('[dockerfile] runner layout OK')"
USER root
EXPOSE 4000
ENV NODE_ENV=production
HEALTHCHECK --interval=30s --timeout=3s --start-period=600s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:4000/api/health || exit 1
CMD ["./startup.sh"]
