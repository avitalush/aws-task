FROM node:22.12.0-alpine
WORKDIR /app

# Build context is the repo root: docker compose build uses `context: .`
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY services/upload-api/package.json services/upload-api/
COPY services/processor/package.json services/processor/
COPY infra/package.json infra/
COPY web/package.json web/
RUN npm ci --workspace infra --include-workspace-root

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY infra infra

CMD ["npm", "start", "--workspace", "infra"]
