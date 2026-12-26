# For agents and people in a hurry

Leyden pays a Lightning invoice with an amount, or a Lightning address, with USDC on Stellar, and turns Lightning payments into USDC on Stellar. The money waits in a contract, `contracts/jar`, that reads the shop's signed bill itself and that only the payment's secret opens. Four small contracts stand around it: `contracts/tab` (many small purchases, two transactions), `contracts/allowance` (a key that can only pay bills, up to a limit), `contracts/price` (a price that three oracles agree on) and `contracts/quantum` (a second, quantum-safe key for an account).

## Check it without trusting us

```bash
node scripts/judge.mjs   # 10 min: installs, runs every test, checks the evidence, makes new payments, prints one table
```

In a clean box: `docker build -f sandbox/Dockerfile -t leyden . && docker run --rm leyden`. Without a network: `docker run --rm --network none leyden --offline`. Or one step at a time:

```bash
pnpm install
pnpm verify          # 20 s: every on-chain claim in docs/evidence.json, against public networks only
pnpm demo            # 30 s: a new account pays a real test invoice through the live provider
pnpm demo:receive    # 30 s: a new account receives a Lightning payment as dollars
pnpm demo --refund   # 2.5 min: the provider stays silent and the payer takes the dollars back
pnpm demo --gone     # 3 min: the payer never comes back, and the dollars go home anyway
pnpm demo:allowance  # 1 min: a key with $1.50 a day pays a bill, and is refused everything else
pnpm demo:tab        # 1 min: one tab, 25 Lightning payments, two transactions
pnpm demo:agent      # 30 s: the server for AI agents (MCP) buys from the web with nothing but the key of a tab
pnpm demo:attacks    # 1.5 min: eight thefts, sent to the ledger, which keeps the failed transactions
pnpm survey          # real invoices of paid web services, read by the contract. Nothing is paid
```

Nothing to fill in, no keys, no wallet. Node 24 and pnpm 10.

## Run and test

```bash
pnpm dev                                  # the site on http://localhost:5190, with the live provider
pnpm typecheck && pnpm lint && pnpm test  # TypeScript: about a minute
cd contracts/jar && cargo test            # the contract that holds the money
cd contracts/tab && cargo test            # and the same in allowance, price and quantum
python contracts/mutants.py tab           # breaks a contract in small ways and counts what its tests notice
```

`lightning/` is a Rust program that CI builds and runs against a private Bitcoin network. Locally: `cargo build` there, then `node test/regtest.mjs target/debug/leyden-lightning` with `bitcoind` on the PATH (Linux).

## Where things are

| Question | File |
|---|---|
| Who can take the dollars, and when? | `contracts/jar/src/lib.rs` |
| How does a contract read a Lightning invoice? | `contracts/jar/src/bill.rs` |
| How can a hundred purchases need two transactions? | `contracts/tab/src/lib.rs`, `packages/pay/src/tab.ts` (payer), `apps/provider/src/tabs.ts` (provider) |
| How does another Lightning app pay from a tab? | `apps/web/src/lib/nwc.ts` (the letters), `connect.ts` (the line) |
| How does another web page take a payment? | `apps/web/public/button.js`, `apps/web/src/lib/caller.ts` |
| Where does the price come from? | `contracts/price/src/lib.rs` |
| How does one touch give two signatures? | `contracts/quantum/src/lib.rs`, `packages/pay/src/quantum.ts`, `apps/web/src/lib/passkey.ts` |
| How does an agent pay a web service (L402, MPP)? | `packages/pay/src/l402.ts`, `packages/agent/src/wallet.ts`; a shop to try it on: `apps/provider/src/richard.ts` |
| What did we get wrong? | `docs/FOUND.md` |
| What can a key with an allowance do? | `contracts/allowance/src/lib.rs`, `packages/pay/src/allowance.ts` |
| How can a provider pay without a Lightning node? | `apps/provider/src/light.ts`, `ecash.ts` |
| What does the app check before it signs? | `packages/pay/src/quote.ts`, `receive.ts`, `address.ts`, `bolt11.ts` |
| What happens when the provider crashes half way? | `apps/provider/src/engine.ts` (paying), `inbound.ts` (receiving) |
| Who sends dollars home when the payer never comes back? | `apps/provider/src/keeper.ts` |
| How is an incoming payment held? | `lightning/src/main.rs` |
| How do we pay a small invoice for a visitor? | `apps/provider/src/house.ts`, `apps/web/src/app/pages/Real.tsx` |
| Which screens exist? | `apps/web/src/app/pages` |

## Rules for changes

- Save a step before touching the outside world, and never trust the database over the ledger.
- Money that moves is a string or a `bigint` in stroops (7 decimals). Only market prices and comparisons with them may be floats.
- Nothing on the site is invented. A number comes from the ledger, the provider or a named source, or it is not shown.
- Messages to people are one plain sentence that says what happened to their money.
- The contract has no upgrade. A change means a new contract, a new release and new evidence.
