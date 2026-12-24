<p align="center">
  <a href="https://leyden-pay.vercel.app"><img src="docs/readme/banner.svg" alt="Leyden: pay any Lightning code with Stellar dollars. A glass jar of dollars beside a card machine that says paid." width="100%"></a>
</p>

<p align="center">
  <a href="https://leyden-pay.vercel.app"><img src="https://img.shields.io/badge/Live_app-open-FFD21F?style=for-the-badge&labelColor=17202B" alt="Live app"></a>
  <a href="https://github.com/mohamedwael201193/leyden/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/mohamedwael201193/leyden/ci.yml?branch=main&style=for-the-badge&label=Checks&labelColor=17202B" alt="Checks"></a>
  <a href="https://github.com/mohamedwael201193/leyden/actions/workflows/live.yml"><img src="https://img.shields.io/github/actions/workflow/status/mohamedwael201193/leyden/live.yml?branch=main&style=for-the-badge&label=Live_payments&labelColor=17202B" alt="Live payments"></a>
  <a href="https://github.com/mohamedwael201193/leyden/actions/workflows/clone.yml"><img src="https://img.shields.io/github/actions/workflow/status/mohamedwael201193/leyden/clone.yml?branch=main&style=for-the-badge&label=Fresh_clone&labelColor=17202B" alt="Fresh clone"></a>
  <a href="https://stellar.expert/explorer/testnet/contract/CDXVI4WJ2ZOZGRMPJEUR6ZNEDY3NHJUSUZTYULUS4CZ2I2BQQE7SZBCD"><img src="https://img.shields.io/badge/Contract-Stellar_testnet-8797A6?style=for-the-badge&labelColor=17202B" alt="Contract on Stellar testnet"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-8797A6?style=for-the-badge&labelColor=17202B" alt="MIT licence"></a>
</p>

<h3 align="center">Scan a shop's Lightning code, pay with USDC on Stellar, and the shop gets bitcoin in about ten seconds.<br>Your dollars wait in a contract that only the shop's own receipt can open.</h3>

<p align="center">
  <b><a href="https://leyden-pay.vercel.app/app?start=guest">Pay for a coffee</a></b> &nbsp;·&nbsp;
  <b><a href="https://leyden-pay.vercel.app/app/shop">Open a till</a></b> &nbsp;·&nbsp;
  <b><a href="https://leyden-pay.vercel.app/app/proof">Try to cheat</a></b> &nbsp;·&nbsp;
  <b><a href="https://leyden-pay.vercel.app/app/provider">Provider, live</a></b> &nbsp;·&nbsp;
  <b><a href="#check-it-in-one-command">Check it in one command</a></b>
</p>

<p align="center"><img src="docs/readme/hero-live.gif" alt="A payment on the live site: dollars drop into the jar, the provider promises, the shop is paid and the receipt prints" width="92%"></p>
<p align="center"><sub>A real payment on the live site, played at 1.75 times its speed. The jar is a Stellar contract, and the shop's wallet belongs to somebody else.</sub></p>

> [!IMPORTANT]
> Leyden runs on test networks: Stellar testnet with Circle's test USDC, and Mutinynet, a public Bitcoin test network. Nobody has audited the code. Nothing here costs real money.

> [!TIP]
> Clone it and run `node scripts/judge.mjs`. It needs no key, runs every test, makes two new payments and prints what passed, in about three minutes. [How](#check-it-in-one-command).

**See it** &nbsp; [How it works](#how-it-works) · [Tour](#a-tour-of-the-product) · [Two live runs](#two-live-runs-one-paid-one-refused) · [Who it is for](#who-it-is-for)<br>
**Trust it** &nbsp; [Check it in one command](#check-it-in-one-command) · [Who can take the money](#who-can-take-the-money) · [What is real, what is test](#what-is-real-what-is-test) · [Proof table](#proof-table)<br>
**Use it** &nbsp; [Library](#add-it-to-a-wallet) · [Link to it](#link-to-it) · [Run your own provider](docs/PROVIDER.md) · [Architecture](#architecture) · [Where each criterion is answered](#where-each-criterion-is-answered)

## Check it in one command

You need [Node 24](https://nodejs.org). No key, no wallet, no settings file, no submodule, nothing to fill in.

```bash
git clone https://github.com/mohamedwael201193/leyden
cd leyden
node scripts/judge.mjs
```

It installs from the lockfile, runs every test, checks the public evidence, makes two new payments and prints one table:

```text
pass  install, from the lockfile
pass  types
pass  tests of the library, the provider and the site            187 tests
pass  tests of the contract, with 3,600 random calls             15 tests
pass  every claim in docs/evidence.json, on the public networks  35 checks passed
pass  a new account pays a real test invoice                     a link to the transaction
pass  a new account receives a Lightning payment                 a link to the transaction
pass  no key or settings file is tracked                         none

8 passed, 0 failed, 0 skipped
```

A missing tool or network is named and **skipped, never counted as passed**. The contract's tests need [rustup](https://rustup.rs), which fetches the pinned compiler by itself.

| In a sandbox | How |
|---|---|
| Docker, nothing installed on your computer | `docker build -f sandbox/Dockerfile -t leyden . && docker run --rm leyden` |
| The same with no network at all | `docker run --rm --network none leyden --offline` |
| GitHub Codespaces | **Code**, then **Codespaces**. The box has Node 24 and rustup, and `node scripts/judge.mjs` works at once |
| Only the site | `pnpm install && pnpm dev`, then http://localhost:5190. It uses the live provider |

The [fresh clone workflow](https://github.com/mohamedwael201193/leyden/actions/workflows/clone.yml) does exactly this on Linux, macOS, Windows and in the Docker sandbox, after every push and every day.

<details>
<summary><b>One step at a time</b></summary>

```bash
npm install --global pnpm@10        # or put "npx pnpm@10" in place of "pnpm"
pnpm install

pnpm verify                         # every on-chain claim, against the public networks only
pnpm demo                           # a new account pays a real test invoice
pnpm demo:receive                   # a new account receives a Lightning payment as dollars
pnpm demo --refund                  # 2.5 minutes: the provider stays silent, the dollars come home

pnpm typecheck && pnpm lint && pnpm test
cd contracts/jar && cargo test      # offline once it is built
```

| Tool | Version | Pinned in |
|---|---|---|
| Node | 24 | `.nvmrc`, `package.json` |
| pnpm | 10.34.5 | `package.json` |
| Rust for the contract | 1.100.1, the compiler that built the released file | `contracts/jar/rust-toolchain.toml` |
| Every package and crate | exact | `pnpm-lock.yaml`, `Cargo.lock` |

</details>

<details>
<summary><b>What <code>pnpm verify</code> proves</b></summary>

It reads the public networks only, never our server, and checks that

- the code on Stellar is, byte for byte, the file GitHub [built in public](https://github.com/mohamedwael201193/leyden/releases/tag/jar-v1.0.0_contracts_jar_jar_pkg1.0.0_cli30.1.0) from this source,
- every payment in [`docs/evidence.json`](docs/evidence.json) moved exactly those dollars between exactly those accounts,
- each secret shown on Stellar has the SHA-256 of its Lightning invoice,
- in two of them the wallet service at the other end, which we do not run, says that the invoice was paid,
- each refund came after its deadline and went to the payer.

</details>

## How it works

Every Lightning invoice carries a hash. Paying the invoice gives back the 32-byte secret behind it, so that secret is the shop's receipt. The jar locks your dollars under the same hash.

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#17202B','primaryTextColor':'#FFFFFF','primaryBorderColor':'#FFD21F','actorBkg':'#17202B','actorBorder':'#FFD21F','actorTextColor':'#FFFFFF','actorLineColor':'#8797A6','signalColor':'#17202B','signalTextColor':'#17202B','noteBkgColor':'#FFD21F','noteTextColor':'#17202B','noteBorderColor':'#F2BD00','sequenceNumberColor':'#FFD21F'}}}%%
sequenceDiagram
    autonumber
    participant You
    participant Jar as Jar on Stellar
    participant P as Provider
    participant Shop as Shop on Lightning
    rect rgb(237, 242, 246)
    You->>Jar: lock(dollars, invoice hash)
    P->>Jar: accept, within two minutes
    P->>Shop: pay the invoice
    Shop-->>P: secret
    P->>Jar: claim(secret)
    Jar-->>P: dollars
    Note over You,Shop: sha256(secret) = invoice hash, or the jar stays shut
    end
```

<p align="center"><sub>Getting paid is the same jar turned round: your browser makes the secret, the provider's node holds the Lightning payment, and your claim is what lets the provider keep it.</sub></p>

**What is new.** Locking money under a payment hash is an old and well-tested idea. What Leyden adds:

- **The shop needs nothing.** Any Lightning invoice, address or LNURL code works, from a wallet that has never heard of Stellar.
- **No waiting for a stranger.** A provider that stays silent loses the payment after two minutes, not after a day. The long deadline starts only once it has promised.
- **Both directions through one contract**, with no owner in either.
- **The payer's side trusts no server.** The app reads the invoice's signature, fetches its own market price, takes the contract from its own build and checks the secret at the end.

## A tour of the product

Every picture was taken on [the live site](https://leyden-pay.vercel.app) on 24 December 2026, at 1440 and 390 px, with new accounts and real test payments.

### 1 · Start with a finger, a guess or your own wallet

<table>
<tr>
<td width="72%"><img src="docs/readme/landing-1440.jpg" alt="The landing page with the jar and the card machine"></td>
<td width="28%" valign="top"><img src="docs/readme/ways-in-390.jpg" alt="Three ways to open a wallet on a phone"><br><sub>390 px</sub></td>
</tr>
</table>

| Way in | What you get | What it asks of you |
|---|---|---|
| **Fingerprint or face** | An account of your own on Stellar, with test dollars, in about fifteen seconds | One touch. No seed phrase, no extension, no email |
| **Just try it** | A test wallet in this browser | One press |
| **Your Stellar wallet** | Varial (formerly Freighter), MetaMask, LOBSTR, xBull and more, through Stellar Wallets Kit | An approval for each signature |

The fingerprint account is OpenZeppelin's smart account, through Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit). Paying takes one touch and receiving takes none. We use no fee service on purpose: it would see the secret of an incoming payment before the ledger does.

### 2 · See the price before anything moves, then watch it move

<table>
<tr>
<td width="50%"><img src="docs/readme/price-1440.jpg" alt="The price step: $4.04 for two flat whites, 1.0% above the market"></td>
<td width="50%"><img src="docs/readme/moving-1440.jpg" alt="Dollars going into the jar, with the four steps of the payment"></td>
</tr>
</table>

The browser compares the provider's price with a market price it fetched itself, and refuses a bad one. Each step on the left is a transaction or a secret that you can open.

### 3 · Do not take our word for it

<table>
<tr>
<td width="55%"><img src="docs/readme/paid-1440.jpg" alt="Shop paid in 9.0 seconds, with the printed receipt and the answer of the shop's wallet"></td>
<td width="45%" valign="top"><img src="docs/readme/payment-1440.jpg" alt="One payment with its three transactions, its secret and its hash"></td>
</tr>
</table>

**Ask the shop** makes your browser ask the shop's own wallet service, which we do not run, whether the money arrived. Every payment keeps a page with its transactions, its secret and its hash.

### 4 · Run a till that ends in dollars

<table>
<tr>
<td width="29%" valign="top"><img src="docs/readme/till-390.jpg" alt="The till on a phone with a QR code for two dollars"></td>
<td width="29%" valign="top"><img src="docs/readme/sold-390.jpg" alt="The till says paid"></td>
<td width="42%" valign="top"><br><b>Type a price and show the code.</b><br><br>Any Lightning wallet on the test network can pay it, and the dollars land in your Stellar wallet a few seconds later.<br><br>No second phone? Press <b>Let our demo customer pay it</b>. It spends what the demo shop earned from other visitors.<br><br>The day's sales stay on the page, each with its transaction, and leave as a CSV.<br><br><a href="https://leyden-pay.vercel.app/app/shop">Open the till</a></td>
</tr>
</table>

### 5 · Watch the provider work

<img src="docs/readme/provider-1440.jpg" alt="The provider's live page: ready to pay, payments finished, seconds from lock to paid shop" width="100%">

The [provider's page](https://leyden-pay.vercel.app/app/provider) shows what it can still pay, how long payments take and the rules it keeps. The numbers include our own tests, and it says so.

## Two live runs, one paid, one refused

**Paid.** A Lightning address that belongs to somebody else, paid with $1.01.

| # | What happened | Proof |
|---|---|---|
| 1 | The payer asked the address for an invoice and locked its dollars under the invoice's hash | in [`docs/evidence.json`](docs/evidence.json) |
| 2 | The provider paid over Lightning, and the secret opened the jar | [47382752…](https://stellar.expert/explorer/testnet/tx/47382752b8f9297db03167d77b2aa4d586b523d32fce0c20fbf1c849d41c6dd0) |
| 3 | The receiver's own service says it was paid | [its answer](https://lnurl.mutinynet.com/verify/7e6e21897a2e5b5c8ac8748795f3bd2cb942118cfbc07342e1185f5922bb9d95/684054e582e385eb5537ac41f19f0ffdfe5a9659ef2909619425074865c3856e) |

**Refused.** The provider stays silent, and nobody has to agree to give the money back.

<table>
<tr>
<td width="50%"><img src="docs/readme/silent-1440.jpg" alt="Nobody answers: the provider has two minutes to promise"></td>
<td width="50%"><img src="docs/readme/home-1440.jpg" alt="Your dollars are home"></td>
</tr>
</table>

| # | What happened | Proof |
|---|---|---|
| 1 | Dollars locked, no promise came | [300b681c…](https://stellar.expert/explorer/testnet/tx/300b681c49a7d8f76f378a4020ba607a8b0732be3a40250b9d6216b189e7b47c) |
| 2 | After two minutes they went back to the payer | [726c279c…](https://stellar.expert/explorer/testnet/tx/726c279c5ec5c47d419cdad1e609449968b5345f33c2356cf74fc43cb1a52984) |

**Attacked.** The [proof page](https://leyden-pay.vercel.app/app/proof) lets you try three thefts against the real contract.

<img src="docs/readme/refused-1440.jpg" alt="Three attempts to cheat, each refused by the contract: WrongSecret, Closed, Closed" width="100%">

**Limits of these runs.** Test money on test networks. The refund is a rehearsal: the provider is asked to stay silent. The three thefts are simulated against the live contract, so a refusal costs nothing and leaves no transaction.

## Who it is for

Shops already take bitcoin. Square has switched on bitcoin payments for [more than a million sellers in the US](https://finance.yahoo.com/news/square-reaches-1-million-bitcoin-173000780.html), paid over Lightning, and BTC Map counted [26,914 merchants worldwide](https://blog.btcmap.org/posts/2026-08/) in August 2026. Somebody whose money is dollars on Stellar first has to sell them for bitcoin and move that to a second wallet, with a fee and a wait at each step. These are the shops Leyden is built for. It cannot pay them yet, because it runs on test networks.

| Who | The situation | What Leyden gives them |
|---|---|---|
| Somebody who saves in USDC on Stellar | The café takes Lightning and they only have dollars | Scan, approve once, and the shop has its bitcoin in about ten seconds |
| A shop or freelancer paid from abroad | The customer has bitcoin, and rent is paid in dollars | A till that takes any Lightning wallet and ends in USDC |
| A Stellar wallet | Users hold dollars and have few places to spend them | [A library](packages/pay) that adds both directions and checks everything itself |
| Whoever runs a provider | They have dollars and a Lightning channel standing idle | 1% of every payment, without ever holding a customer's money |

The provider's 1% is inside the price you see. The jar itself charges nothing.

## Who can take the money

| If | Then |
|---|---|
| The provider pays the shop | The secret opens the jar, and the dollars go to the provider only |
| The provider never promises | After two minutes anyone can send the dollars back, and they can only go to you |
| The Lightning payment fails | The provider gives the dollars back at once |
| The provider promises and then stops | The way back opens after 48 hours, well after any Lightning payment can still finish |
| Somebody guesses a secret | The contract checks it against the hash and nothing moves |

<table>
<tr><th width="50%">What holds</th><th width="50%">What remains</th></tr>
<tr>
<td valign="top">

- The jar has no owner, no fee, no pause and no upgrade
- Dollars leave it in two ways only: to the payee with the secret, or back to the payer
- One hash holds money once, ever
- The app signs one exact permission and nothing wider

</td>
<td valign="top">

- No audit
- One provider. If it is offline, nothing new can be paid, and open payments still come home without it
- A stranger who sees an invoice first can use up its hash. Nobody loses money, and the next invoice works
- A lost passkey is a lost account. There is no recovery contact yet

</td>
</tr>
</table>

<details>
<summary><b>The other direction: when you are the one being paid</b></summary>

| If | Then |
|---|---|
| You open the jar | Your claim makes the secret public, and only then can the provider take the Lightning payment |
| You never open it | After five minutes the dollars go back to the provider, and only then does the Lightning payment go back to its payer |
| Nobody pays the code | It runs out after ten minutes and nothing moves |
| The held payment would run out too soon | It goes back before any dollars go into the jar |

</details>

The full picture, with everything a stranger can and cannot spoil: [SECURITY.md](SECURITY.md).

## What is real, what is test

<table>
<tr><th width="50%">Real and live</th><th width="50%">Test, or ours</th></tr>
<tr>
<td valign="top">

- The contract on Stellar, and every transaction linked here
- The Lightning node, its channel and its payments
- The shop's wallet and the public address, both run by other people
- The bitcoin price, from two exchanges
- Fingerprint accounts on a real device

</td>
<td valign="top">

- All money: test USDC and Mutinynet sats
- The one provider is run by us
- The coffee shop is a demo. Its invoice and payment are not
- The demo customer is ours and spends what the demo shop earned
- Most payments so far are our own tests

</td>
</tr>
</table>

**Not done yet.** No payment on the main network: [the script](apps/provider/scripts/mainnet.ts) that puts the released jar there is written and was rehearsed on testnet from the first step to the last. `@leyden/pay` is not on npm. BOLT 12 offers do not work, because they reveal their hash too late for a jar that is filled first. One payment is between $0.50 and $25.

## Proof table

| Claim | How to check it | Where it comes from |
|---|---|---|
| The code on Stellar is this code | `pnpm verify`, first line | [public build](https://github.com/mohamedwael201193/leyden/actions/workflows/release-contract.yml) of [`lib.rs`](contracts/jar/src/lib.rs) |
| Dollars cannot be created, lost or paid twice | `cargo test` in `contracts/jar` | [3,600 random calls](contracts/jar/src/test/random.rs), checked after every one |
| A shop is paid in about ten seconds | `pnpm demo`, or pay for a coffee | [245a83d8…](https://stellar.expert/explorer/testnet/tx/245a83d841c927ac69a713fe68284e912de50c82b799921462b10e367377da75) to [e439d0e9…](https://stellar.expert/explorer/testnet/tx/e439d0e90b24ac49157119cb372f8f849b1c2b879732970914c8a2c00c69179d) |
| A Lightning payment becomes dollars | `pnpm demo:receive`, or use the till | [d44beda4…](https://stellar.expert/explorer/testnet/tx/d44beda456ba728f66c2742b7c0086e5eaa8f98cf62a8481ddf896f74f07f0f6) to [429c07ee…](https://stellar.expert/explorer/testnet/tx/429c07eed3eef730fb462188f006feec9956387ef4aa262467aa24411ceb375e) |
| A silent provider gets nothing | `pnpm demo --refund` | [726c279c…](https://stellar.expert/explorer/testnet/tx/726c279c5ec5c47d419cdad1e609449968b5345f33c2356cf74fc43cb1a52984) |
| Money nobody collects goes back in the safe order | `pnpm verify`, last section | [477403cb…](https://stellar.expert/explorer/testnet/tx/477403cbc876fcfb7121f9b16e65664f689be45d2046e6fad3f5a63d1f483c84) |
| An account without a seed phrase can pay | open one with your fingerprint | [2c7c8f78…](https://stellar.expert/explorer/testnet/tx/2c7c8f786c1374d82b323962b817bc5c924b6e5b38ecb6f323ce73866dd19000) |
| A held payment survives a sudden stop of the node | the `lightning` job in [checks](https://github.com/mohamedwael201193/leyden/actions/workflows/ci.yml) | [`regtest.mjs`](lightning/test/regtest.mjs), with two real nodes |
| It works today, not only on the day of the demo | the [live workflow](https://github.com/mohamedwael201193/leyden/actions/workflows/live.yml) | new accounts pay, sell and cheat every six hours |

## Add it to a wallet

```ts
const invoice = decodeInvoice(scannedCode);               // read here, not by a server
const quote = await provider.quote(invoice.text);
const check = checkQuote(invoice, quote, marketPrice);    // your own market price
if (!check.ok) throw new Error(check.problems[0].message);

const { xdr } = await jar.buildLock(wallet.address, quote);
await jar.sendLock(await wallet.sign(xdr));               // the only signature
await provider.pay(quote.id, wallet.address);
```

[`packages/pay`](packages/pay) has the whole set: paying, receiving, refunds, contract accounts and Lightning addresses. It never sees a key.

### Link to it

Anyone with a Lightning address can put this on a page, and people with dollars on Stellar can pay it. The payer still sees the price and approves it.

```
https://leyden-pay.vercel.app/app?code=refund@lnurl.mutinynet.com&amount=2
```

## Architecture

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#17202B','primaryTextColor':'#FFFFFF','primaryBorderColor':'#FFD21F','lineColor':'#8797A6','clusterBkg':'#FFF3C4','clusterBorder':'#F2BD00','titleColor':'#17202B','edgeLabelBackground':'#EDF2F6','tertiaryTextColor':'#17202B'}}}%%
flowchart LR
    subgraph yours [On your side]
        web[Site and app<br/>apps/web]
        lib[Library<br/>packages/pay]
        web --> lib
    end
    subgraph run [Whoever runs a provider]
        prov[Provider<br/>apps/provider]
        node[Lightning node<br/>lightning]
        db[(Every step,<br/>saved first)]
        prov --> node
        prov --> db
    end
    subgraph nets [Public networks]
        jar[The jar<br/>contracts/jar]
        ln((Lightning))
    end
    lib -- quote --> prov
    lib -- lock, claim, refund --> jar
    prov -- accept, claim --> jar
    node -- pay, hold --> ln
```

| Folder | What is in it |
|---|---|
| [`contracts/jar`](contracts/jar) | The jar, a Soroban contract with six calls: `lock`, `accept`, `claim`, `give_back`, `refund`, `get` |
| [`apps/provider`](apps/provider) | Quotes, pays the shop, collects from the jar, receives for you and survives restarts |
| [`lightning`](lightning) | A small Lightning node in Rust with a local door |
| [`packages/pay`](packages/pay) | The library for any wallet |
| [`apps/web`](apps/web) | The site and the app |
| [`scripts`](scripts), [`sandbox`](sandbox) | The one-command check and its Docker box |

The state machine, the HTTP interface and what happens when anything stops half way: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). For people and tools in a hurry: [AGENTS.md](AGENTS.md).

## Where each criterion is answered

| Criterion | Look at |
|---|---|
| **Working product** | [Pay for a coffee](https://leyden-pay.vercel.app/app?start=guest), then [`node scripts/judge.mjs`](#check-it-in-one-command) and [two live runs](#two-live-runs-one-paid-one-refused) |
| **Innovation** | [How it works](#how-it-works): two networks, one hash, both directions, no owner |
| **Market fit** | [Who it is for](#who-it-is-for), and [the till](https://leyden-pay.vercel.app/app/shop) |
| **Code quality** | [Checks](https://github.com/mohamedwael201193/leyden/actions/workflows/ci.yml), [the contract](contracts/jar/src/lib.rs) and [its tests](contracts/jar/src/test), [SECURITY.md](SECURITY.md) |

## Next

1. The released jar on the main network, first with one dollar.
2. `@leyden/pay` on npm.
3. A second provider, run by somebody else, so that prices compete.
4. A security review before the limits go up.

## Licence

MIT. Every push is searched for keys, and there are none in the repository. Photographs by Shixart1985 (CC BY 2.0) and Takeaway (CC BY-SA 3.0), from Wikimedia Commons. The USDC, Stellar and Bitcoin marks belong to their owners.

<p align="center"><sub>Leyden · Stellar testnet and Mutinynet · named after the Leyden jar, the first thing that could hold a charge</sub></p>
