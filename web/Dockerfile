FROM node:22.12.0-alpine
WORKDIR /app

# Build context is the repo root (docker-compose.yml: `context: .`)
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY services/upload-api/package.json services/upload-api/
COPY services/processor/package.json services/processor/
COPY infra/package.json infra/
COPY web/package.json web/
RUN npm ci --workspace web --include-workspace-root

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY web web
RUN npm run build --workspace web

# `vite preview` serves the build and forwards /api to upload-api (API_URL).
# Vite writes a temporary file next to vite.config.ts, so the user must own that folder.
RUN chown node:node /app/web
USER node
EXPOSE 5173
CMD ["npm", "run", "preview", "--workspace", "web"]
