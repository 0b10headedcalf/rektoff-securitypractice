ARG RUST_VERSION=1.99
ARG SOLANA_VERSION=4.1.2
ARG DOCKER_VERSION=29

FROM docker:${DOCKER_VERSION}-cli AS docker-cli

# ---- Stage 1: compile the API and the grader -------------------------------
FROM rust:${RUST_VERSION}-bookworm AS builder
WORKDIR /src/backend
COPY backend/ ./
RUN cargo build --release --locked -p api -p grader

# ---- Stage 2: runtime ------------------------------------------------------
FROM rust:${RUST_VERSION}-bookworm
ARG SOLANA_VERSION

RUN apt-get update \
 && apt-get install -y --no-install-recommends bzip2 ca-certificates curl \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home app \
 && chown -R app:app /usr/local/rustup /usr/local/cargo

USER app
ENV HOME=/home/app
ENV PATH=/home/app/.local/share/solana/install/active_release/bin:$PATH
RUN curl -sSfL "https://release.anza.xyz/v${SOLANA_VERSION}/install" | sh \
 && cargo-build-sbf --version

WORKDIR /app
COPY --chown=app:app backend/levels backend/levels

# Compile every level once. This downloads platform-tools and all crates, so
# player submissions later only recompile one file and need no network.
RUN set -eu; \
    for program in backend/levels/*/program; do \
      (cd "$program" && cargo-build-sbf); \
    done

COPY --from=builder /src/backend/target/release/api /src/backend/target/release/grader /app/bin/

# Only the trusted API controller gets daemon access. The disposable worker
# image removes this client and never receives a daemon socket or host mount.
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker

ENV LEVELS_DIR=/app/backend/levels CARGO_NET_OFFLINE=true API_BIND=0.0.0.0
EXPOSE 8787
CMD ["/app/bin/api"]
