# Multi-stage Dockerfile for @pairprep/runner

FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/runner/package.json ./apps/runner/

RUN npm ci

COPY packages/shared ./packages/shared
COPY apps/runner ./apps/runner

RUN npm run --workspace=packages/shared build && \
    npm run --workspace=apps/runner build

RUN npm prune --omit=dev

FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV NODE_OPTIONS="--max-old-space-size=64"
ENV PORT=4000

COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/runner/package.json ./apps/runner/
COPY --from=builder /app/apps/runner/dist ./apps/runner/dist

RUN mkdir -p /var/run/pairprep-runner && chown node:node /var/run/pairprep-runner

USER node

EXPOSE 4000

CMD ["sh", "-c", "exec flock -n /var/run/pairprep-runner/runner.lock node apps/runner/dist/index.js"]
