# One small image: the Lightning node and the provider that drives it.

FROM rust:1.96-slim-bookworm AS lightning
RUN apt-get update && apt-get install -y --no-install-recommends build-essential clang cmake pkg-config libssl-dev && rm -rf /var/lib/apt/lists/*
WORKDIR /build
COPY lightning/Cargo.toml lightning/Cargo.lock ./
# The libraries compile once and stay cached until their versions change.
RUN mkdir src && echo 'fn main() {}' > src/main.rs && cargo build --release --locked && rm -rf src
COPY lightning/src ./src
RUN touch src/main.rs && cargo build --release --locked

FROM node:24-bookworm-slim AS provider
RUN npm install --global pnpm@10.34.5
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/pay packages/pay
COPY apps/provider apps/provider
RUN pnpm install --frozen-lockfile --filter @leyden/provider... \
 && pnpm --filter @leyden/pay build \
 && pnpm --filter @leyden/provider build \
 && pnpm --filter @leyden/provider deploy --legacy --prod /out

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libssl3 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=provider /out ./
COPY --from=lightning /build/target/release/leyden-lightning /usr/local/bin/leyden-lightning
ENV NODE_ENV=production LN_BIN=/usr/local/bin/leyden-lightning LN_URL=http://127.0.0.1:9740
RUN mkdir -p data && chown -R node:node /app
USER node
EXPOSE 8787
CMD ["node", "--disable-warning=ExperimentalWarning", "dist/main.js"]
