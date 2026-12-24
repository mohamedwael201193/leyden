# A clean Linux box with everything Leyden's checks need. Nothing from your computer is mounted, and no key exists.
#   docker build -f sandbox/Dockerfile -t leyden . && docker run --rm leyden
#   docker run --rm --network none leyden --offline     the same without a network
FROM node:24-bookworm
RUN npm install --global pnpm@10.34.5
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain none
ENV PATH=/root/.cargo/bin:$PATH
WORKDIR /leyden
COPY . .
RUN pnpm install --frozen-lockfile && cd contracts/jar && cargo test --locked --no-run
ENTRYPOINT ["node", "scripts/judge.mjs"]
