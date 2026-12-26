# For agents and people in a hurry

Leyden pays any Lightning invoice or address with USDC on Stellar, and turns Lightning payments into USDC on Stellar. The money waits in a contract, `contracts/jar`, that reads the shop's signed bill itself and that only the payment's secret opens. A second contract, `contracts/allowance`, lets a key pay such bills up to a limit and do nothing else.

## Check it without trusting us

```bash
node scripts/judge.mjs   # 4 min: installs, runs every test, checks the evidence, makes three payments, prints one table
```

In a clean box: `docker build -f sandbox/Dockerfile -t leyden . && docker run --rm leyden`. Without a network: `docker run --rm --network none leyden --offline`. Or one step at a time:

```bash
pnpm install
pnpm verify          # 5 s: every on-chain claim in docs/evidence.json, against public networks only
pnpm demo            # 30 s: a new account pays a real test invoice through the live provider
pnpm demo:receive    # 30 s: a new account receives a Lightning payment as dollars
pnpm demo --refund   # 2.5 min: the provider stays silent and the dollars come home
pnpm demo:allowance  # 1 min: a key with $1.50 a day pays a bill, and is refused everything else
```

Nothing to fill in, no keys, no wallet. Node 24 and pnpm 10.

## Run and test

```bash
pnpm dev                                  # the site on http://localhost:5190, with the live provider
pnpm typecheck && pnpm lint && pnpm test  # TypeScript: about a minute
cd contracts/jar && cargo test            # the contract that holds the money
cd contracts/allowance && cargo test      # the contract that limits a key
```

`lightning/` is a Rust program that CI builds and runs against a private Bitcoin network. Locally: `cargo build` there, then `node test/regtest.mjs target/debug/leyden-lightning` with `bitcoind` on the PATH (Linux).

## Where things are

| Question | File |
|---|---|
| Who can take the dollars, and when? | `contracts/jar/src/lib.rs` |
| How does a contract read a Lightning invoice? | `contracts/jar/src/bill.rs` |
| What can a key with an allowance do? | `contracts/allowance/src/lib.rs`, `packages/pay/src/allowance.ts` |
| How can a provider pay without a Lightning node? | `apps/provider/src/light.ts`, `ecash.ts` |
| What does the app check before it signs? | `packages/pay/src/quote.ts`, `receive.ts`, `address.ts`, `bolt11.ts` |
| What happens when the provider crashes half way? | `apps/provider/src/engine.ts` (paying), `inbound.ts` (receiving) |
| How is an incoming payment held? | `lightning/src/main.rs` |
| How do we pay a small invoice for a visitor? | `apps/provider/src/house.ts`, `apps/web/src/app/pages/Real.tsx` |
| Which screens exist? | `apps/web/src/app/pages` |

## Rules for changes

- Save a step before touching the outside world, and never trust the database over the ledger.
- Money that moves is a string or a `bigint` in stroops (7 decimals). Only market prices and comparisons with them may be floats.
- Nothing on the site is invented. A number comes from the ledger, the provider or a named source, or it is not shown.
- Messages to people are one plain sentence that says what happened to their money.
- The contract has no upgrade. A change means a new contract, a new release and new evidence.
