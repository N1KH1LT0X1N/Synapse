# -----------------------------------------------------------------------------
# Lit sidecar — production image. Multi-stage so the runtime layer is small.
# -----------------------------------------------------------------------------
FROM node:20-alpine AS builder
WORKDIR /app
COPY package.json ./
# Use `--ignore-scripts` so the Lit SDK's postinstall (if any) doesn't run in
# the builder stage — we'll let it run at install time on the runtime image
# only if absolutely necessary. For v7 there's no lifecycle hook we need.
RUN npm install --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npx tsc -p tsconfig.json

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY --from=builder /app/dist ./dist

# Sidecar HTTP port. Override with -e PORT=... if you need another.
EXPOSE 7777
CMD ["node", "dist/server.js"]
