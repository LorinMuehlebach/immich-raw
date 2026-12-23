# immich-raw MCP server (HTTP): agents edit and cull photos in Immich with their own Immich API key.
# Build from the repository root:
#   docker build -f services/editor-mcp/Dockerfile -t immich-raw-mcp .

FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /src
COPY . .
RUN npm ci --no-audit --no-fund && npm run build

# Debian: Chromium's libraries. Node 24 runs the server's TypeScript as it is (type stripping).
FROM node:24-bookworm-slim
WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY --from=build /src /app
# Mesa's Vulkan and GL drivers: --gpu with the host's /dev/dri (see the README). Without them, or
# without --gpu, Chromium renders on the CPU (SwiftShader).
RUN npx playwright-core install --with-deps chromium \
 && apt-get update && apt-get install -y --no-install-recommends mesa-vulkan-drivers libgl1-mesa-dri libegl1 \
 && rm -rf /var/lib/apt/lists/*
# Where Immich and the optional culler are: the container names from Immich's docker-compose.yml
# and deploy/compose.example.yml. Chromium's shared memory goes to /tmp (Docker's /dev/shm is 64 MB).
ENV IMMICH_URL=http://immich-server:2283 \
    RAW_MCP_CULLER_URL=http://immich-culler:8080/immich-raw/culler/api/v1 \
    RAW_MCP_TRANSPORT=http \
    RAW_MCP_HOST=0.0.0.0 \
    RAW_MCP_PORT=8790 \
    RAW_MCP_CHROMIUM_ARGS=--disable-dev-shm-usage
USER node
EXPOSE 8790
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:8790/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "services/editor-mcp/src/main.ts"]
