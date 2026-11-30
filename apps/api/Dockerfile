# SuperSaaS API image (NestJS: REST + Socket.io + BullMQ workers in one process).
# Build from the REPO ROOT (npm workspaces):
#   docker build -f apps/api/Dockerfile -t supersaas-api .
# Run:       node dist/src/main            (default CMD; listens on $PORT, Cloud Run sets 8080)
# Migrate:   node dist/src/db/migrate.js   (Cloud Run Job, same image)

FROM node:22-bookworm-slim AS deps
WORKDIR /repo
# Every workspace manifest so `npm ci` matches the root lockfile.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/e2e/package.json apps/e2e/
COPY apps/wireframe/package.json apps/wireframe/
COPY packages/shared/package.json packages/shared/

FROM deps AS build
RUN npm ci -w apps/api --include-workspace-root
COPY apps/api apps/api
RUN npm run build -w apps/api

FROM deps AS prod-deps
RUN npm ci -w apps/api --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=prod-deps /repo/node_modules node_modules
# npm nests a package here when the root holds another major (ajv 8 vs the root's ajv 6, T09); without it the API can't boot.
COPY --from=prod-deps /repo/apps/api/node_modules apps/api/node_modules
COPY --from=build /repo/apps/api/package.json apps/api/package.json
COPY --from=build /repo/apps/api/dist apps/api/dist
COPY --from=build /repo/apps/api/drizzle apps/api/drizzle
# The Prompt Library (P01): the AI prompts are plain files read at start-up (src/ai/prompt-library.ts finds /repo/prompts).
COPY prompts prompts
WORKDIR /repo/apps/api
USER node
EXPOSE 8080
ENV PORT=8080
CMD ["node", "dist/src/main"]
