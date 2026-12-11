# syntax=docker/dockerfile:1.7
#
# Orbit container image: API, web UI and background jobs in one static
# binary (CGO_ENABLED=0, pure-Go SQLite) on distroless static, non-root.
#
# Base images are pinned by digest. Update one with:
#   docker buildx imagetools inspect <image>:<tag>
#
# Runtime layout:
#   /usr/local/bin/orbit   binary (root-owned, read-only)
#   /data                   SQLite database, WAL and backups, 0700 65532:65532
#   /etc/orbit             optional orbit.yaml (mount read-only; set ORBIT_CONFIG)
#   /run/secrets/*          credentials (mount read-only; never baked into the image)

ARG NODE_IMAGE=docker.io/library/node:24.11.1-alpine3.22@sha256:2867d550cf9d8bb50059a0fff528741f11a84d985c732e60e19e8e75c7239c43
ARG GO_IMAGE=docker.io/library/golang:1.27.5-trixie@sha256:523e75d7317f946a01ec5c2be132f9b54a7440a23c82cc1c05410652921e8001
ARG RUNTIME_IMAGE=gcr.io/distroless/static-debian13:nonroot@sha256:d62067879de890a1def9da0e7766b7d20810a5e5555cef8506b752437d7a3e88

# ---- Web UI ----
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS web
WORKDIR /src/web
RUN corepack enable && corepack prepare pnpm@11.23.0 --activate
COPY web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml web/.npmrc ./
RUN pnpm install --frozen-lockfile
COPY web/ ./
# Test files type-checked by the build import the shared capture-grammar vectors.
COPY testdata/parse-vectors.json testdata/safe-next-vectors.json /src/testdata/
RUN mkdir -p /src/internal/webui/dist && pnpm run build

# ---- Binary ----
FROM --platform=$BUILDPLATFORM ${GO_IMAGE} AS build
ARG TARGETOS
ARG TARGETARCH
ARG VERSION=dev
ENV CGO_ENABLED=0 GOTOOLCHAIN=local GOFLAGS=-mod=readonly
WORKDIR /src
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download && go mod verify
COPY cmd/ cmd/
COPY internal/ internal/
COPY migrations/ migrations/
COPY --from=web /src/internal/webui/dist/ internal/webui/dist/
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -buildvcs=false \
      -ldflags "-s -w -buildid= -X main.version=${VERSION}" -o /out/orbit ./cmd/orbit
# Directory skeleton (the final image has no shell).
RUN install -d -m 0700 -o 65532 -g 65532 /rootfs/data && install -d -m 0755 /rootfs/etc/orbit

# ---- Runtime ----
FROM ${RUNTIME_IMAGE}
ARG VERSION=dev
LABEL org.opencontainers.image.title="orbit" \
      org.opencontainers.image.description="Personal life-capture app: tasks, notes, reminders and files" \
      org.opencontainers.image.source="https://github.com/aurimasniekis/go-orbit" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.base.name="gcr.io/distroless/static-debian13:nonroot"
COPY --from=build --chown=0:0 --chmod=0555 /out/orbit /usr/local/bin/orbit
COPY --from=build /rootfs/ /
COPY --chown=0:0 --chmod=0444 LICENSE NOTICE /usr/share/doc/orbit/
# The management listener (metrics, health) stays on loopback inside the
# container; the health check below uses it. Publish it only deliberately.
ENV ORBIT_HTTP_LISTEN=:8080 \
    ORBIT_HTTP_MANAGEMENT_LISTEN=127.0.0.1:9090 \
    ORBIT_DATABASE_PATH=/data/orbit.db \
    ORBIT_STORAGE_PATH=/data/blobs
USER 65532:65532
WORKDIR /data
VOLUME ["/data"]
EXPOSE 8080/tcp
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD ["/usr/local/bin/orbit", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/orbit"]
CMD ["serve"]
