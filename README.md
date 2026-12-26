<p align="center">
  <a href="https://leyden-pay.vercel.app"><img src="docs/readme/banner.svg" alt="Leyden: pay any Lightning code with Stellar dollars. A glass jar of dollars beside a card machine that says paid." width="100%"></a>
</p>

<p align="center">
  <a href="https://leyden-pay.vercel.app"><img src="https://img.shields.io/badge/Live_app-open-FFD21F?style=for-the-badge&labelColor=17202B" alt="Live app"></a>
  <a href="https://github.com/mohamedwael201193/leyden/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/mohamedwael201193/leyden/ci.yml?branch=main&style=for-the-badge&label=Checks&labelColor=17202B" alt="Checks"></a>
  <a href="https://github.com/mohamedwael201193/leyden/actions/workflows/live.yml"><img src="https://img.shields.io/github/actions/workflow/status/mohamedwael201193/leyden/live.yml?branch=main&style=for-the-badge&label=Live%20payments&labelColor=17202B" alt="Live payments"></a>
  <a href="https://github.com/mohamedwael201193/leyden/actions/workflows/clone.yml"><img src="https://img.shields.io/github/actions/workflow/status/mohamedwael201193/leyden/clone.yml?branch=main&style=for-the-badge&label=Fresh%20clone&labelColor=17202B" alt="Fresh clone"></a>
  <a href="https://stellar.expert/explorer/testnet/contract/CAWO4MCPBKCAT5A36EIZLIGHKCR3DGFIHS5ZVH5LFBFQXJPXA7DKUKKP"><img src="https://img.shields.io/badge/Contract-Stellar_testnet-8797A6?style=for-the-badge&labelColor=17202B" alt="Contract on Stellar testnet"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-8797A6?style=for-the-badge&labelColor=17202B" alt="MIT licence"></a>
</p>

<h3 align="center">Scan a shop's Lightning code, pay with USDC on Stellar, and the shop gets bitcoin in about ten seconds.<br>The contract reads the shop's signed bill itself, and only the shop's own receipt opens it.</h3>

<p align="center">
  <b><a href="https://leyden-pay.vercel.app/app?start=guest">Pay for a coffee</a></b> &nbsp;·&nbsp;
  <b><a href="https://leyden-pay.vercel.app/app/shop">Open a till</a></b> &nbsp;·&nbsp;
  <b><a href="https://leyden-pay.vercel.app/#read">Change a bill</a></b> &nbsp;·&nbsp;
  <b><a href="https://leyden-pay.vercel.app/app/proof">Try to cheat</a></b> &nbsp;·&nbsp;
  <b><a href="https://leyden-pay.vercel.app/app/allowance">Give an allowance</a></b> &nbsp;·&nbsp;
  <b><a href="#check-it-in-one-command">Check it in one command</a></b>
</p>

<p align="center"><img src="docs/readme/hero-live.gif" alt="A payment on the live site: the contract reads the shop's bill, dollars drop into the jar, the provider promises, the shop is paid and the receipt prints" width="92%"></p>
<p align="center"><sub>A real payment on the live site, played at 1.75 times its speed. The jar is a Stellar contract, and the shop's wallet belongs to somebody else.</sub></p>

> [!IMPORTANT]
> Leyden runs on test networks: Stellar testnet with Circle's test USDC, and Mutinynet, a public Bitcoin test network. Nobody has audited the code. Nothing here costs real money.

> [!TIP]
> Clone it and run `node scripts/judge.mjs`. It needs no key, runs every test, makes three new payments and prints what passed, in about four minutes. [How](#check-it-in-one-command).

**See it** &nbsp; [What is new](#the-contract-reads-the-bill) · [How it works](#how-it-works) · [Tour](#a-tour-of-the-product) · [Three live runs](#three-live-runs-paid-refused-attacked) · [Who it is for](#who-it-is-for)<br>
**Trust it** &nbsp; [Check it in one command](#check-it-in-one-command) · [Who can take the money](#who-can-take-the-money) · [What is real, what is test](#what-is-real-what-is-test) · [Proof table](#proof-table)<br>
**Use it** &nbsp; [Library](#add-it-to-a-wallet) · [For AI agents](#give-an-ai-agent-an-allowance) · [Link to it](#link-to-it) · [Run your own provider](docs/PROVIDER.md) · [Architecture](#architecture) · [Where each criterion is answered](#where-each-criterion-is-answered)

## The contract reads the bill

A Lightning invoice is a bill that the shop's own node has signed. Everywhere else a contract is *told* what such a bill says: a hash, an amount, a deadline. This one takes the bill itself. It recovers the shop's key from the signature on the ledger, reads the amount and the time, compares the price with an oracle, and refuses a bill with a single letter changed.

<table>
<tr>
<td width="50%"><img src="docs/readme/bill-1440.jpg" alt="A Lightning invoice in colours: the live contract has read its amount, its hash, its end and the node that signed it"></td>
<td width="50%"><img src="docs/readme/bill-refused-1440.jpg" alt="One letter changed: refused by the contract"></td>
</tr>
</table>

Try it [on the live page](https://leyden-pay.vercel.app/#read): press any letter, or paste an invoice of your own, also one for real bitcoin. We searched for another contract that reads these invoices, also on other chains, and found none.

**What becomes possible once a contract can read a bill**

| | |
|---|---|
| **An allowance that can only pay bills** | You approve a key once, with your fingerprint. A program, a child or a colleague can then pay Lightning bills from your account up to a daily limit, and can do nothing else with it. [A second contract](contracts/allowance) reads each bill before it lets the key pay |
| **Anybody can be the provider** | Providers put themselves on a list in the contract, with a bond. One that promises and then goes silent pays a tenth of the payment to you. They need [no Lightning node](docs/PROVIDER.md#the-short-way-ecash) |
| **The contract judges the price** | It knows the satoshis and the dollars, so it asks an oracle and refuses what is too expensive |
| **Receipts for other contracts** | `receipt(hash, node)` returns the secret that a shop's node has given out for its bill |

## Check it in one command

You need [Node 24](https://nodejs.org). No key, no wallet, no settings file, no submodule, nothing to fill in.

```bash
git clone https://github.com/mohamedwael201193/leyden
cd leyden
node scripts/judge.mjs
```

It installs from the lockfile, runs every test, checks the public evidence, makes three new payments and prints one table:

```text
pass  install, from the lockfile
pass  types
pass  tests of the library, the providers, the agent, the site   @@TESTS@@ tests
pass  tests of the jar, with 36,000 random calls                 36 tests
pass  tests of the allowance                                     10 tests
pass  every claim in docs/evidence.json, on the public networks  46 checks passed
pass  a new account pays a real test invoice                     a link to the transaction
pass  a new account receives a Lightning payment                 a link to the transaction
pass  a key with an allowance pays, and is refused the rest      a link to the transaction
pass  no key or settings file is tracked                         none

10 passed, 0 failed, 0 skipped
```

A missing tool or network is named and **skipped, never counted as passed**. The contracts' tests need [rustup](https://rustup.rs), which fetches the pinned compiler by itself.

| In a sandbox | How |
|---|---|
| Docker, nothing installed on your computer | `docker build -f sandbox/Dockerfile -t leyden . && docker run --rm leyden` |
| The same with no network at all | `docker run --rm --network none leyden --offline` |
| GitHub Codespaces | **Code**, then **Codespaces**. The box comes with Node 24 and rustup |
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
pnpm demo:allowance                 # a key with $1.50 a day pays a bill, and is refused everything else
pnpm demo:attacks                   # five thefts, sent for real. The ledger keeps the failed transactions
pnpm survey                         # real invoices of paid web services, read by the contract. Nothing is paid

pnpm typecheck && pnpm lint && pnpm test
cd contracts/jar && cargo test      # offline once it is built
cd ../allowance && cargo test
python contracts/mutants.py jar     # 20 minutes: breaks the contract in every small way and counts what the tests notice
```

| Tool | Version | Pinned in |
|---|---|---|
| Node | 24 | `.nvmrc`, `package.json` |
| pnpm | 10.34.5 | `package.json` |
| Rust for the contracts | 1.100.1, the compiler that builds the released files | `contracts/jar/rust-toolchain.toml` |
| Every package and crate | exact | `pnpm-lock.yaml`, `Cargo.lock` |

</details>

<details>
<summary><b>What <code>pnpm verify</code> proves</b></summary>

It reads the public networks only, never our server, and checks that

- the code of both contracts on Stellar is, byte for byte, the file that GitHub [built in public](https://github.com/mohamedwael201193/leyden/releases) from this source,
- the bill inside each payment is signed by the Lightning node that was paid,
- every payment in [`docs/evidence.json`](docs/evidence.json) moved exactly those dollars between exactly those accounts,
- each secret shown on Stellar has the SHA-256 of its Lightning invoice,
- the contract keeps that secret as a receipt that other contracts can read,
- a payment from an allowance was signed by the key with the limit, and not by the owner,
- the wallet service at the other end, which we do not run, says that the invoice was paid,
- each refund came after its deadline and went to the payer,
- the five thefts are on the ledger, failed, and moved nothing.

</details>

## How it works

Every Lightning invoice carries a hash. Paying the invoice gives back the 32-byte secret behind it, so that secret is the shop's receipt. The jar reads the hash out of the bill and locks your dollars under it.

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#17202B','primaryTextColor':'#FFFFFF','primaryBorderColor':'#FFD21F','actorBkg':'#17202B','actorBorder':'#FFD21F','actorTextColor':'#FFFFFF','actorLineColor':'#8797A6','signalColor':'#17202B','signalTextColor':'#17202B','noteBkgColor':'#FFD21F','noteTextColor':'#17202B','noteBorderColor':'#F2BD00','sequenceNumberColor':'#FFD21F'}}}%%
sequenceDiagram
    autonumber
    participant You
    participant Jar as Jar on Stellar
    participant P as Provider
    participant Shop as Shop on Lightning
    rect rgb(237, 242, 246)
    You->>Jar: pay(dollars, the bill itself)
    Note over Jar: reads the shop's signature, amount and time, and asks an oracle about the price
    P->>Jar: accept, within two minutes, with a bond behind it
    P->>Shop: pay the invoice
    Shop-->>P: secret
    P->>Jar: claim(secret)
    Jar-->>P: dollars
    Note over You,Shop: sha256(secret) = the hash in the bill, or the jar stays shut
    end
```

<p align="center"><sub>Getting paid is the same jar turned round: your browser makes the secret, the provider's node holds the Lightning payment, and your claim is what lets the provider keep it.</sub></p>

**What is old and what is new.** Locking money under a payment hash is an old and well-tested idea. What Leyden adds, besides [reading the bill](#the-contract-reads-the-bill):

- **The shop needs nothing.** Any Lightning invoice, address or LNURL code works, from a wallet that has never heard of Stellar.
- **No waiting for a stranger.** A provider that stays silent loses the payment after two minutes, not after a day, and the same bill can go to another one. The long deadline starts only once somebody has promised.
- **Nobody can block a bill in the jar.** Any number of people can have dollars in it for the same one.
- **Both directions through one contract**, with no owner in either.
- **The payer's side trusts no server.** The app reads the invoice too, fetches its own market price, takes the contract from its own build and checks the secret at the end.

## A tour of the product

Every picture was taken on [the live site](https://leyden-pay.vercel.app) on 24 and 26 December 2026, at 1440 and 390 px, with new accounts and real test payments.

### 1 · Start with a finger, one press or your own wallet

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
<td width="50%"><img src="docs/readme/price-1440.jpg" alt="The price step: $4.04 for two flat whites, and beside it the bill as the contract has read it"></td>
<td width="50%"><img src="docs/readme/moving-1440.jpg" alt="Dollars going into the jar, with the four steps of the payment"></td>
</tr>
</table>

The contract reads the bill before anything moves, and your browser says whether it reads the same. The price is compared twice: by the browser with two exchanges, and by the contract with an oracle. Each step on the left is a transaction or a secret that you can open.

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

### 5 · Give somebody an allowance

<table>
<tr>
<td width="74%"><img src="docs/readme/allowance-1440.jpg" alt="An allowance of five dollars a day for a shopping agent, with the settings for an AI agent and a bar that shows what is left"></td>
<td width="26%" valign="top"><img src="docs/readme/allowance-paid-390.jpg" alt="Somebody else's phone has paid with the allowance"></td>
</tr>
</table>

One touch gives a key with a daily limit. Hand it over as a QR code, or paste the settings into an AI agent. The key pays Lightning bills and nothing else. If you like, it pays only one Lightning node: paste a bill of the shop, and the contract reads the node out of it. [Give one](https://leyden-pay.vercel.app/app/allowance), and take it away again.

### 6 · See everybody who can pay

<img src="docs/readme/provider-1440.jpg" alt="The provider's live page: ready to pay, payments finished, seconds from lock to paid shop, and the list of all providers with their bonds" width="100%">

The [provider's page](https://leyden-pay.vercel.app/app/provider) shows what ours can still pay, how long payments take, and the list that the contract keeps. The numbers include our own tests, and it says so. When you pay, ours is asked first. The others name their price when you ask for it, or when ours cannot pay.

## Three live runs: paid, refused, attacked

**Paid.** A Lightning address that belongs to somebody else, paid with $0.81 through a provider that has no Lightning node.

| # | What happened | Proof |
|---|---|---|
| 1 | The payer handed the contract the address's own bill and $0.81 | [6b8d13e1…](https://stellar.expert/explorer/testnet/tx/6b8d13e114eb74f9109cfede907dc7adaee85cac8160f95935cb6661d62a5ea7) |
| 2 | The provider promised, with a tenth of it tied from its bond | [72528ba5…](https://stellar.expert/explorer/testnet/tx/72528ba5388fd16bd1a4c97e158793e4ff0ae6461baa3974dbee5fd27a39086f) |
| 3 | It paid over Lightning, and the secret opened the jar, ten seconds after the first step | [959edb4d…](https://stellar.expert/explorer/testnet/tx/959edb4ddd5752913ccc04fd523c9046e07cb325fe4703ff15208b63adc7dfe1) |
| 4 | The address's own service, which we do not run, says that it was paid | [ask it](https://lnurl.mutinynet.com/verify/7e6e21897a2e5b5c8ac8748795f3bd2cb942118cfbc07342e1185f5922bb9d95/5f0671a6f09998a247423684939c438bf1f0e8582d24325bcd9093239d8ee39c) |

**Refused.** The provider stays silent, and nobody has to agree to give the money back.

<table>
<tr>
<td width="50%"><img src="docs/readme/silent-1440.jpg" alt="Nobody answers: the provider has two minutes to promise"></td>
<td width="50%"><img src="docs/readme/home-1440.jpg" alt="Your dollars are home"></td>
</tr>
</table>

| # | What happened | Proof |
|---|---|---|
| 1 | Dollars locked, no promise came | [a3201b8a…](https://stellar.expert/explorer/testnet/tx/a3201b8a10ad348b477182802f8773b6532156d96c70723f0b9aeb258d4e265f) |
| 2 | After two minutes they went back to the payer | [c9b1f7e6…](https://stellar.expert/explorer/testnet/tx/c9b1f7e6ecdd512167fcbe9010dc24bd18d0570918ce0702221c5a826d51a4a1) |

**Attacked.** The [proof page](https://leyden-pay.vercel.app/app/proof) lets you try five thefts against the real contract. A wallet never sends a call that cannot work, so [a script](apps/provider/scripts/attacks-testnet.ts) has sent all five on purpose. The ledger keeps them as failed transactions, each with the contract's own reason:

| Theft | Reason | On the ledger |
|---|---|---|
| One letter of the shop's bill is another | `WrongChecksum` | [72299513…](https://stellar.expert/explorer/testnet/tx/722995131ea0c31fe3428d4377231d1ca36088701938deee3c80fea7e70b1321) |
| A tenth more than the market price | `TooExpensive` | [55a41a76…](https://stellar.expert/explorer/testnet/tx/55a41a76136a6a7af3704eb5ab7b333eba70b7f71ed1c7abff0329bb91cbbe45) |
| A guess in place of the shop's secret | `WrongSecret` | [e7b5c24e…](https://stellar.expert/explorer/testnet/tx/e7b5c24efd5a97dcbf8939ed51f759ba2b7fc79237accd83c66af70e92e6458f) |
| The secret of a finished payment, once more | `Closed` | [6079d2dc…](https://stellar.expert/explorer/testnet/tx/6079d2dc35e0a25089b6ea97d5e9add03f7c3f491d33db3113b5d557c8f4224c) |
| The dollars of a finished payment, back to the payer | `Closed` | [c1d6c306…](https://stellar.expert/explorer/testnet/tx/c1d6c3068a87db05742d1d4fcc12f337af0624919b10f36d3dfd34def25a2a24) |

<img src="docs/readme/refused-1440.jpg" alt="Five attempts to cheat, each refused by the contract: WrongChecksum, TooExpensive, WrongSecret, Closed, Closed" width="100%">

**Limits of these runs.** Test money on test networks. The refund is a rehearsal: the provider is asked to stay silent. On the proof page the thefts are only simulated against the live contract, so trying them costs nothing.

## Who it is for

Shops already take bitcoin. Square has switched on bitcoin payments for [more than a million sellers in the US](https://finance.yahoo.com/news/square-reaches-1-million-bitcoin-173000780.html), paid over Lightning, and BTC Map counted [26,914 merchants worldwide](https://blog.btcmap.org/posts/2026-08/) in August 2026. Your savings are in dollars, the café takes bitcoin, and nobody should have to change. But somebody whose money is dollars on Stellar first has to sell them for bitcoin and move that to a second wallet, with a fee and a wait at each step. These are the shops Leyden is built for. It cannot pay them yet, because it runs on test networks.

| Who | The situation | What Leyden gives them |
|---|---|---|
| Somebody who saves in USDC on Stellar | The café takes Lightning and they only have dollars | Scan, approve once, and the shop has its bitcoin in about ten seconds |
| A shop or freelancer paid from abroad | The customer has bitcoin, and rent is paid in dollars | A till that takes any Lightning wallet and ends in USDC |
| Whoever runs an AI agent | It should pay for things, and it should not be able to empty the account | A key with a daily limit that a contract keeps, and [a server](packages/agent) that any agent can use |
| A Stellar wallet | Users hold dollars and have few places to spend them | [A library](packages/pay) that adds both directions and checks everything itself |
| Whoever runs a provider | They have a few dollars, and a Lightning channel or a little ecash, standing idle | 1% of every payment, without ever holding a customer's money |

The provider's 1% is inside the price you see. The jar itself charges nothing.

## Who can take the money

| If | Then |
|---|---|
| The provider pays the shop | The secret opens the jar, and the dollars go to the provider only |
| The provider never promises | After two minutes anyone can send the dollars back, and they can only go to you. The same bill can then go to another provider |
| The Lightning payment fails | The provider gives the dollars back at once |
| Your account cannot take them back | They wait in the jar, and anyone can send them home once it can. The provider is free of its promise |
| The provider promises and then stops | The way back opens after 48 hours, well after any Lightning payment can still finish, with a tenth of the payment on top from its bond |
| Somebody guesses a secret | The contract checks it against the hash and nothing moves |

<table>
<tr><th width="50%">What holds</th><th width="50%">What remains</th></tr>
<tr>
<td valign="top">

- The jar has no owner, no fee, no pause and no upgrade
- Dollars leave it in two ways only: to the payee with the secret, or back to the payer
- Once a bill is paid through the jar, nobody can promise for it any more
- Nobody can stand in the way of somebody else's payment
- The app signs exactly the call that it has built, whatever a server proposes

</td>
<td valign="top">

- No audit
- Two providers, and we run both. If all are offline, nothing new can be paid, and open payments still come home without them
- Two people who pay the same bill, the second of them through a dishonest provider, [can both be charged](SECURITY.md#known-limits)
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

- The contracts on Stellar, and every transaction linked here
- The Lightning node, its channel and its payments
- The shop's wallet and the public address, both run by other people
- The bitcoin price, from two exchanges in your browser and from an oracle in the contract
- Fingerprint accounts on a real device

</td>
<td valign="top">

- All money: test USDC and Mutinynet sats
- Both providers are run by us
- The coffee shop is a demo. Its invoice and payment are not
- The demo customer is ours and spends what the demo shop earned
- Most payments so far are our own tests

</td>
</tr>
</table>

**Not done yet.** No payment on the main network: [the script](apps/provider/scripts/mainnet.ts) that puts the released jar there is written and was rehearsed on testnet from the first step to the last. `@leyden/pay` is not on npm. The contracts are new since 26 December: [AI reviewers attacked them](SECURITY.md#how-the-contracts-were-tested), and the ones that run now are the result. So most of what they have carried is our own tests. BOLT 12 offers do not work, because they reveal their hash too late for a jar that is filled first. One payment is between one cent and $25. Services that sell to agents on the main network cannot be bought from yet, because Leyden runs on test networks.

## Proof table

| Claim | How to check it | Where it comes from |
|---|---|---|
| The code on Stellar is this code | `pnpm verify`, first lines | [public build](https://github.com/mohamedwael201193/leyden/actions/workflows/release-contract.yml) of [`contracts`](contracts) |
| A contract reads Lightning bills as other software does | `cargo test bills` in `contracts/jar` | [every example of the specification, 2,000 random bills against another implementation](contracts/jar/src/test/bills.rs) |
| Dollars cannot be created, lost or paid twice | `cargo test` in `contracts/jar` | [36,000 random calls](contracts/jar/src/test/random.rs), checked after every one |
| The tests notice when a rule is missing | `python contracts/mutants.py jar` | @@MUTANTS@@ |
| The contract reads real bills of the main network too | `pnpm survey` | @@SURVEY@@ |
| A shop is paid in about ten seconds | `pnpm demo`, or pay for a coffee | [4b755e45…](https://stellar.expert/explorer/testnet/tx/4b755e45ab8c3c10f093564e651bcc2f8c773843677175c1f58ac271d43ff896) to [ade60a45…](https://stellar.expert/explorer/testnet/tx/ade60a459d0607f5180668244567cc22092a1e318e64475ee98521b3645dc6df) |
| A Lightning payment becomes dollars | `pnpm demo:receive`, or use the till | [cd00f358…](https://stellar.expert/explorer/testnet/tx/cd00f358a88f5dbd9c7445409b0b70db6ce77106f83ea512c94e4cfda8ac7547) to [8e6e16cb…](https://stellar.expert/explorer/testnet/tx/8e6e16cbeda5faffdadf07526459101bf35de0a3ad753a3084b71c9ad2548038) |
| A key with an allowance can pay bills and nothing else | `pnpm demo:allowance`, and [with the ledger's own signature check](contracts/allowance/src/test.rs) | [86f3cce1…](https://stellar.expert/explorer/testnet/tx/86f3cce1d4c4198697501a2773572054dee09b0954cc68086351ad34eb7b2ae6), signed by the key and not by the owner |
| A silent provider gets nothing | `pnpm demo --refund` | [c9b1f7e6…](https://stellar.expert/explorer/testnet/tx/c9b1f7e6ecdd512167fcbe9010dc24bd18d0570918ce0702221c5a826d51a4a1) |
| A payer who takes no dollars back cannot hurt a provider | [the test](contracts/jar/src/test.rs), and once for real | [released](https://stellar.expert/explorer/testnet/tx/de7db08e88452ad612e5e122c92b17c843037d88fbfab233eee0a067eae43cd3), then [sent home](https://stellar.expert/explorer/testnet/tx/c4372e234454948f71a1a9b14273fa5e0f39ab8b2b1d6db756bd9116032ee6a0) |
| A provider needs no Lightning node | [ten minutes](docs/PROVIDER.md#the-short-way-ecash) | [959edb4d…](https://stellar.expert/explorer/testnet/tx/959edb4ddd5752913ccc04fd523c9046e07cb325fe4703ff15208b63adc7dfe1) |
| An ecash purse survives lost answers, a slow mint, sudden stops and two copies at once | `pnpm test` | [`light.test.ts`](apps/provider/test/light.test.ts), with a mint that signs for real |
| A held payment survives a sudden stop of the node | the `lightning` job in [checks](https://github.com/mohamedwael201193/leyden/actions/workflows/ci.yml) | [`regtest.mjs`](lightning/test/regtest.mjs), with two real nodes |
| It works today, not only on the day of the demo | the [live workflow](https://github.com/mohamedwael201193/leyden/actions/workflows/live.yml) | new accounts pay, sell and cheat every six hours |

## Add it to a wallet

```ts
const invoice = decodeInvoice(scannedCode);               // read here, not by a server
const quote = await provider.quote(invoice.text);
const check = checkQuote(invoice, quote, marketPrice);    // your own market price
if (!check.ok) throw new Error(check.problems[0].message);

const { xdr } = await jar.buildLock(wallet.address, quote, invoice.text);
await jar.sendLock(await wallet.sign(xdr));               // the only signature
await provider.pay(quote.id, wallet.address);
```

[`packages/pay`](packages/pay) has the whole set: paying, receiving, refunds, contract accounts, allowances, every provider on the ledger and Lightning addresses. It never sees a wallet's key.

### Give an AI agent an allowance

Give one [on the site](https://leyden-pay.vercel.app/app/allowance), choose **An AI agent** and copy the settings into any agent that speaks the Model Context Protocol. It gets five tools: `allowance`, `read_invoice`, `pay_invoice`, `pay_address` and `buy_from_web`. Each payment names its own upper limit, and the contract keeps the one for the day.

The last tool opens a shopping street that is there already. Many web services take only Lightning: they answer `402 Payment Required` with an invoice (L402). [One public index](https://402index.io) lists @@LISTED@@ such addresses. None of them has to know what Stellar is. The agent pays the invoice from its dollars, shows the secret and gets the answer.

```
> Pay 60 cents to refund@lnurl.mutinynet.com
  paid 1,225 sats for $0.61 in 14.6 s, secret 7bfd1d04…
> And once more
  refused: This is more than what is left of the allowance.
```

That is a real run, through the first version of the contracts. [Its transaction](https://stellar.expert/explorer/testnet/tx/b4a5723abbabe280711db827b33fcfb7257e7909d5e69307384ed04715a93f03), and the server: [`packages/agent`](packages/agent).

### Link to it

Anyone with a Lightning address can put this on a page, and people with dollars on Stellar can pay it. The payer still sees the price and approves it.

```
https://leyden-pay.vercel.app/app?code=refund@lnurl.mutinynet.com&amount=2
```

## Architecture

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#17202B','primaryTextColor':'#FFFFFF','primaryBorderColor':'#FFD21F','lineColor':'#8797A6','clusterBkg':'#FFF3C4','clusterBorder':'#F2BD00','titleColor':'#17202B','edgeLabelBackground':'#17202B','tertiaryTextColor':'#17202B'}}}%%
flowchart LR
    subgraph yours [On your side]
        web[Site and app<br/>apps/web]
        lib[Library<br/>packages/pay]
        agent[AI agent<br/>packages/agent]
        web --> lib
        agent --> lib
    end
    subgraph run [Whoever runs a provider]
        prov[Provider<br/>apps/provider]
        node[Lightning node,<br/>or a purse of ecash]
        db[(Every step,<br/>saved first)]
        prov --> node
        prov --> db
    end
    subgraph nets [Public networks]
        jar[The jar<br/>contracts/jar]
        allow[The allowance<br/>contracts/allowance]
        ln((Lightning))
    end
    lib -- quote --> prov
    lib -- pay, claim, refund --> jar
    allow -- limits a key --> jar
    prov -- accept, claim --> jar
    node -- pay, hold --> ln
```

| Folder | What is in it |
|---|---|
| [`contracts/jar`](contracts/jar) | The jar: reads bills, holds dollars, keeps the list of providers and their bonds |
| [`contracts/allowance`](contracts/allowance) | A policy for smart accounts: a key that can pay bills up to a limit |
| [`apps/provider`](apps/provider) | Quotes, pays the shop, collects from the jar, receives for you and survives restarts. With a Lightning node or without one |
| [`lightning`](lightning) | A small Lightning node in Rust with a local door |
| [`packages/pay`](packages/pay) | The library for any wallet |
| [`packages/agent`](packages/agent) | A server through which AI agents pay from an allowance |
| [`apps/web`](apps/web) | The site and the app |
| [`scripts`](scripts), [`sandbox`](sandbox) | The one-command check and its Docker box |

The state machine, the HTTP interface and what happens when anything stops half way: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). For people and tools in a hurry: [AGENTS.md](AGENTS.md).

## Where each criterion is answered

| Criterion | Look at |
|---|---|
| **Working product** | [Pay for a coffee](https://leyden-pay.vercel.app/app?start=guest), then [`node scripts/judge.mjs`](#check-it-in-one-command) and [three live runs](#three-live-runs-paid-refused-attacked) |
| **Innovation** | [The contract reads the bill](#the-contract-reads-the-bill), and [change one yourself](https://leyden-pay.vercel.app/#read). [An allowance that can only pay bills](contracts/allowance/src/lib.rs) |
| **Market fit** | [Who it is for](#who-it-is-for), [the till](https://leyden-pay.vercel.app/app/shop) and [the allowance](https://leyden-pay.vercel.app/app/allowance) |
| **Code quality** | [Checks](https://github.com/mohamedwael201193/leyden/actions/workflows/ci.yml), [the contracts](contracts) and [their tests](contracts/jar/src/test), [SECURITY.md](SECURITY.md) |

## Next

1. Both contracts on the main network, first with one dollar.
2. `@leyden/pay` on npm.
3. Providers that other people run, so that prices compete.
4. A security review before the limits go up.

## Licence

MIT. Every push is searched for keys, and there are none in the repository. Photographs by Shixart1985 (CC BY 2.0) and Takeaway (CC BY-SA 3.0), from Wikimedia Commons. The USDC, Stellar and Bitcoin marks belong to their owners.

<p align="center"><sub>Leyden · Stellar testnet and Mutinynet · named after the Leyden jar, the first thing that could hold a charge</sub></p>
