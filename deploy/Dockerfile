# immich-raw container: the editor at /immich-raw/, and a pass-through to Immich that adds the
# Edit RAW button (see nginx.conf.template). Build from the repository root:
#   docker build -f deploy/Dockerfile -t immich-raw .

# The build output is the same on every platform, so it is built once on the builder's own
# platform, also when building images for other platforms (e.g. arm64).
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /src
# The release shown on immich-plugin-loader's status page (plugin.json); the image workflow passes
# the tag's version.
ARG IMMICH_RAW_VERSION=dev
ENV IMMICH_RAW_VERSION=$IMMICH_RAW_VERSION
COPY . .
# npm run build also fetches AI Denoise's model from darktable-ai's GitHub release (pinned and
# checked, scripts/fetch-rawnind.mjs): the image ships it.
RUN npm ci --no-audit --no-fund && npm run build

FROM nginx:1.29-alpine
# Where Immich and the optional culler are; the defaults are the container names from Immich's
# docker-compose.yml and deploy/compose.example.yml.
# HEIC_DECODER: device (the device's own HEVC decoder only), libheif (also libheif, downloaded
# from LIBHEIF_URL by the browser when needed; empty: jsDelivr) or off. See deploy/README.md.
ENV IMMICH_URL=http://immich-server:2283 \
    CULLER_URL=http://immich-culler:8080 \
    HEIC_DECODER=device \
    LIBHEIF_URL= \
    NGINX_ENVSUBST_FILTER=IMMICH_URL|CULLER_URL|HEIC_DECODER|LIBHEIF_URL
COPY deploy/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /src/apps/editor/dist /usr/share/nginx/html/immich-raw
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -q -O /dev/null http://127.0.0.1/immich-raw/ || exit 1
