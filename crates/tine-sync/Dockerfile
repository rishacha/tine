# syntax=docker/dockerfile:1
#
# Build the tine-sync server image. Build context is the *repository root*
# (the crate is a workspace member, so `cargo build -p tine-sync` needs the
# workspace manifests):
#
#   docker build -f crates/tine-sync/Dockerfile -t <registry>/tine-sync:dev .
#
FROM rust:1-bookworm AS builder
WORKDIR /src
# The crate is a workspace member and the root manifest lists every member, so
# the whole workspace must be present for `cargo build -p tine-sync` to resolve.
# The build context is the repository root (see Dockerfile.dockerignore).
COPY . .
RUN cargo build --release -p tine-sync

FROM debian:bookworm-slim AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY --from=builder /src/target/release/tine-sync /usr/local/bin/tine-sync
# Match the host PUID/PGID the Compose stack runs the container as.
RUN useradd -u 1000 -U -m -s /usr/sbin/nologin tinesync \
    && mkdir -p /data \
    && chown -R tinesync:tinesync /data
USER tinesync
ENV TINE_SYNC_DATA_DIR=/data TINE_SYNC_LISTEN=0.0.0.0:8080
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/tine-sync"]
