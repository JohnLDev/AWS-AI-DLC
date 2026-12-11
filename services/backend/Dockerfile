# syntax=docker/dockerfile:1
# Build a partir da raiz do monorepo: docker build -f services/backend/Dockerfile .
# Imagens fixadas por digest (SECURITY-10). Atualizações vêm pelo Dependabot.
# Multi-arquitetura: docker buildx build --platform linux/arm64,linux/amd64 -f services/backend/Dockerfile .

FROM node:26-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY services/backend/package.json services/backend/
RUN npm ci --workspace packages/shared --workspace services/backend --include-workspace-root --ignore-scripts
COPY packages/shared packages/shared
COPY services/backend services/backend
RUN npm run build --workspace packages/shared && npm run build --workspace services/backend

FROM node:26-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY services/backend/package.json services/backend/
RUN npm ci --workspace packages/shared --workspace services/backend --omit=dev --ignore-scripts

# Runtime sem shell, sem gerenciador de pacotes e sem root (SECURITY-09).
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:74cf04c584a2d4a68f1dfe329f2cde4d98e5bdc37e760b4c7fe5bcb8874c9e67
WORKDIR /app
ENV NODE_ENV=production
COPY --from=prod-deps --chown=nonroot:nonroot /app/node_modules ./node_modules
COPY --from=build --chown=nonroot:nonroot /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=build --chown=nonroot:nonroot /app/packages/shared/dist ./packages/shared/dist
COPY --from=build --chown=nonroot:nonroot /app/services/backend/package.json ./services/backend/package.json
COPY --from=build --chown=nonroot:nonroot /app/services/backend/dist ./services/backend/dist
# Certificados públicos do RDS (https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem), para DATABASE_SSL_CA_PATH.
COPY --chown=nonroot:nonroot services/backend/certs ./services/backend/certs
USER nonroot
EXPOSE 3000
# API por padrão. O worker usa o comando: ["services/backend/dist/src/entrypoints/worker.js"]
CMD ["services/backend/dist/src/entrypoints/api.js"]
