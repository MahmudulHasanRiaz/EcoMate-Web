FROM node:24.22.1-alpine AS builder
# Build OOMed (backend nest build, CI #933); at default ~2GB heap in CI #933; 4GB for build stage only
ENV NODE_OPTIONS=--max-old-space-size=4096
ARG VITE_API_URL=/api
ENV VITE_API_URL=${VITE_API_URL}
WORKDIR /app
COPY package*.json ./
COPY apps/pos/package.json apps/pos/package.json
COPY packages/deepmerge packages/deepmerge
RUN --mount=type=cache,target=/root/.npm npm install
COPY apps/pos apps/pos
WORKDIR /app/apps/pos
RUN npm run build # fresh-build

FROM nginx:stable-alpine AS runner
COPY --from=builder /app/apps/pos/dist /usr/share/nginx/html/pos
COPY apps/pos/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:80/pos/ || exit 1
CMD ["nginx", "-g", "daemon off;"]
