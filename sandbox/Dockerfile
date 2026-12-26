# A clean Linux box with everything Leyden's checks need. Nothing from your computer is mounted, and no key exists.
#   docker build -f sandbox/Dockerfile -t leyden . && docker run --rm leyden
#   docker run --rm --network none leyden --offline     the same without a network
FROM node:24-bookworm
RUN npm install --global pnpm@10.34.5
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain none
ENV PATH=/root/.cargo/bin:$PATH
WORKDIR /leyden
COPY . .
RUN pnpm install --frozen-lockfile
# The same place that the judge's script uses, so nothing is compiled twice.
ENV CARGO_TARGET_DIR=/leyden/contracts/target CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0
RUN for c in jar allowance tab price quantum; do (cd contracts/$c && cargo test --locked --no-run) || exit 1; done
ENTRYPOINT ["node", "scripts/judge.mjs"]
