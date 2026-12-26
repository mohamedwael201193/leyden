# Check it yourself

You need [Node 24](https://nodejs.org). No key, no wallet, no settings file, no submodule, nothing to fill in.

```bash
git clone https://github.com/mohamedwael201193/leyden
cd leyden
node scripts/judge.mjs
```

It installs from the lockfile, runs every test, checks the public evidence, makes new payments with new accounts and prints one table:

```text
pass  install, from the lockfile
pass  types
pass  tests of the library, the providers, the agent, the site   294 tests
pass  tests of the jar, with 36,000 random calls                 36 tests
pass  tests of the allowance                                     10 tests
pass  tests of the tab                                           13 tests
pass  tests of the price guard                                   5 tests
pass  tests of the quantum-safe key                              3 tests
pass  every claim in docs/evidence.json, on the public networks  67 checks passed, 0 failed, 5 not checked
pass  a new account pays a real test invoice                     a link to the transaction
pass  a new account receives a Lightning payment                 a link to the transaction
pass  a key with an allowance pays, and is refused the rest      a link to the transaction
pass  one tab, ten Lightning payments, two transactions          a link to the transaction
pass  no key or settings file is tracked                         none

14 passed, 0 failed, 0 skipped
```

A missing tool or network is named and **skipped, never counted as passed**. The contracts' tests need [rustup](https://rustup.rs), which fetches the pinned compiler by itself.

| In a sandbox | How |
|---|---|
| Docker, nothing installed on your computer | `docker build -f sandbox/Dockerfile -t leyden . && docker run --rm leyden` |
| The same with no network at all | `docker run --rm --network none leyden --offline` |
| GitHub Codespaces | **Code**, then **Codespaces**. The box comes with Node 24 and rustup |
| Only the site | `pnpm install && pnpm dev`, then http://localhost:5190. It uses the live provider |

The [fresh clone workflow](https://github.com/mohamedwael201193/leyden/actions/workflows/clone.yml) does exactly this on Linux, macOS, Windows and in the Docker sandbox, after every push and every day.

## One step at a time

```bash
npm install --global pnpm@10        # or put "npx pnpm@10" in place of "pnpm"
pnpm install

pnpm verify                         # every claim about the ledger, against public networks only
pnpm demo                           # a new account pays a real test invoice
pnpm demo:receive                   # a new account receives a Lightning payment as dollars
pnpm demo:tab 100 10                # one tab, a hundred Lightning payments, two transactions
pnpm demo --refund                  # 2.5 minutes: the provider stays silent, the payer takes the dollars back
pnpm demo --gone                    # 3 minutes: the provider stays silent and the payer never comes back. The dollars go home anyway
pnpm demo:allowance                 # a key with $1.50 a day pays a bill, and is refused everything else
pnpm demo:agent                     # the real server for AI agents buys from the web with the key of a tab
pnpm demo:attacks                   # eight thefts, sent for real. The ledger keeps the failed transactions
pnpm survey                         # real invoices of paid web services, read by the contract. Nothing is paid

pnpm typecheck && pnpm lint && pnpm test
cd contracts/jar && cargo test      # the same in ../tab, ../allowance, ../price and ../quantum
python contracts/mutants.py jar     # 20 minutes: breaks a contract in small ways and counts what the tests notice
```

| Tool | Version | Pinned in |
|---|---|---|
| Node | 24 | `.nvmrc`, `package.json` |
| pnpm | 10.34.5 | `package.json` |
| Rust for the contracts | 1.100.1, the compiler that builds the released files | `contracts/*/rust-toolchain.toml` |
| Every package and crate | exact | `pnpm-lock.yaml`, `Cargo.lock` |

## What `pnpm verify` proves

It reads public networks only, never our provider, and checks that

- the code of all five contracts on Stellar is, byte for byte, the file that GitHub [built in public](https://github.com/mohamedwael201193/leyden/releases) from this source,
- the jar asks the price guard, and three oracles answer it right now,
- the bill inside each payment is signed by the Lightning node that was paid,
- every payment in [`evidence.json`](evidence.json) moved exactly those dollars between exactly those accounts,
- each secret shown on Stellar has the SHA-256 of its Lightning invoice, and the contract keeps it as a receipt that other contracts can read,
- the tab was closed with a voucher that the payer's key has signed, all hundred receipts fit, and the receiver's own service says "paid" for three of them that are picked by chance,
- an account with two keys gave both signatures, and the quantum-safe one is good,
- a payment from an allowance was signed by the key with the limit, and not by the owner,
- the wallet service at the other end, which we do not run, says that the invoice was paid,
- each refund came after its deadline and went to the payer,
- the eight thefts are on the ledger, failed, and moved nothing.

A check that cannot be made, because a service does not answer, is counted and named at the end. It never counts as passed.

[The site](https://leyden-pay.vercel.app/app/proof) does the same in your browser, with [the same code](../apps/web/src/lib/evidence.ts). The wallet services at the other end do not answer browsers, so there the site passes their answers on.

## Where each claim comes from

| Claim | How to check it | Source |
|---|---|---|
| A contract reads Lightning bills as other software does | `cargo test bills` in `contracts/jar` | [every example of the specification, 2,000 random bills against another implementation](../contracts/jar/src/test/bills.rs) |
| Dollars cannot be created, lost or paid twice | `cargo test` in `contracts/jar` | [36,000 random calls](../contracts/jar/src/test/random.rs), checked after every one |
| One lying oracle changes nothing | `cargo test` in `contracts/price` | [the test](../contracts/price/src/test.rs) |
| A voucher is worth nothing without the shop's secret | `cargo test` in `contracts/tab` | [the test](../contracts/tab/src/test.rs), and [both sides together](../apps/provider/test/tabs.test.ts) |
| The tests notice when a rule is missing | `python contracts/mutants.py jar` | 239 of 252. The other 13 change nothing or cannot be reached. |
| A payer who takes no dollars back cannot hurt a provider | [the test](../contracts/jar/src/test.rs), and once for real on an earlier copy of the jar | [released](https://stellar.expert/explorer/testnet/tx/de7db08e88452ad612e5e122c92b17c843037d88fbfab233eee0a067eae43cd3), then [sent home](https://stellar.expert/explorer/testnet/tx/c4372e234454948f71a1a9b14273fa5e0f39ab8b2b1d6db756bd9116032ee6a0) |
| An ecash purse survives lost answers, a slow mint, sudden stops and two copies at once | `pnpm test` | [`light.test.ts`](../apps/provider/test/light.test.ts), with a mint that signs for real |
| A held payment survives a sudden stop of the node | the `lightning` job in [checks](https://github.com/mohamedwael201193/leyden/actions/workflows/ci.yml) | [`regtest.mjs`](../lightning/test/regtest.mjs), with two real nodes |
