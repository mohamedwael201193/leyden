# Leyden

[![checks](https://github.com/mohamedwael201193/leyden/actions/workflows/ci.yml/badge.svg)](https://github.com/mohamedwael201193/leyden/actions/workflows/ci.yml) [![live](https://github.com/mohamedwael201193/leyden/actions/workflows/live.yml/badge.svg)](https://github.com/mohamedwael201193/leyden/actions/workflows/live.yml) [![fresh clone](https://github.com/mohamedwael201193/leyden/actions/workflows/clone.yml/badge.svg)](https://github.com/mohamedwael201193/leyden/actions/workflows/clone.yml)

**Pay any Lightning code with Stellar dollars. Get paid from any Lightning wallet in Stellar dollars.**

Your dollars wait in a jar on Stellar. Only the shop's own receipt can open it. The other way round, only your own secret can.

<p align="center"><img src="docs/readme/landing.jpg" alt="The Leyden landing page: a glass jar of dollars and a card machine" width="92%"></p>

**[Try it](https://leyden-pay.vercel.app)** · [Check every claim](#check-every-claim-in-one-command) · [Provider, live](https://leyden-pay.vercel.app/app/provider) · [The jar on Stellar](https://stellar.expert/explorer/testnet/contract/CDXVI4WJ2ZOZGRMPJEUR6ZNEDY3NHJUSUZTYULUS4CZ2I2BQQE7SZBCD) · [Built in public](https://github.com/mohamedwael201193/leyden/releases/tag/jar-v1.0.0_contracts_jar_jar_pkg1.0.0_cli30.1.0)

## Try it in two minutes

1. Open **[leyden-pay.vercel.app](https://leyden-pay.vercel.app)** and press **Try it, no wallet**. You get a test account on Stellar with Circle's test USDC, in about ten seconds.
2. Buy **two flat whites**. The shop's wallet sits at a public Lightning service that we do not run. What the shop earns there pays our demo customer below.
3. Watch your dollars go into the jar, the provider promise, the shop get paid and the jar open.
4. Press **Ask the shop**. Your browser asks the shop's own wallet whether it was paid.
5. Try **What if the provider disappears?** Nobody answers, and after two minutes your dollars come home.

Then turn it around. Open **[Shop](https://leyden-pay.vercel.app/app/shop)**, type a price and press **Let our demo customer pay it**: a Lightning wallet pays your code, and the dollars land in your Stellar wallet a few seconds later.

You can also connect your own Stellar wallet, scan any invoice, Lightning address or LNURL code from the Mutinynet test network, or open the **Demo shop** on a second phone and pay it from the first.

<p align="center"><img src="docs/readme/phone.jpg" alt="Four phone screens: buy a coffee, the price, the jar filling, the shop's wallet says paid" width="92%"></p>

## Who it is for

Shops already take bitcoin. Square has switched on bitcoin payments for [more than a million sellers in the US](https://finance.yahoo.com/news/square-reaches-1-million-bitcoin-173000780.html), paid over Lightning, and BTC Map counted [26,914 merchants worldwide](https://blog.btcmap.org/posts/2026-08/) in August 2026. Somebody whose money is dollars on Stellar first has to sell them for bitcoin and move that to a second wallet, with a fee and a wait at each step.

| Who | The situation | What Leyden gives them |
|---|---|---|
| Somebody who saves in USDC on Stellar | The café takes Lightning and they only have dollars | Scan, approve one transaction, and the shop has its bitcoin in about ten seconds |
| A shop or freelancer paid from abroad | The customer has bitcoin, and rent and suppliers are paid in dollars | A till that takes any Lightning wallet and ends in USDC, with the day's sales as a CSV |
| A Stellar wallet | Users hold dollars and have few places to spend them | [`@leyden/pay`](packages/pay), a library that adds both directions and checks everything itself |
| Whoever runs a provider | They have dollars and a Lightning channel standing idle | 1% of every payment, without ever holding a customer's money |

**What it costs.** The provider's 1% is inside the price you see. The jar itself charges nothing.

## What is new here

Locking money under a payment hash is an old and well-tested idea. What Leyden adds:

- **The shop needs nothing.** Any Lightning invoice, address or LNURL code works, from a wallet that has never heard of Stellar.
- **One signature, no waiting for a stranger.** A provider that stays silent loses the payment after two minutes, not after a day. The long deadline starts only once it has promised.
- **Both directions through one contract**, with no owner in either.
- **The payer's side trusts no server.** The app reads the invoice's signature, fetches its own market price, takes the contract from its own build, and checks the secret at the end.

## Three ways in

| Way | What you get | What it asks of you |
|---|---|---|
| **Fingerprint or face** | A real account of your own on Stellar, with test dollars, in about fifteen seconds | One touch. No seed phrase, no extension, no email, no XLM |
| **Just try it** | A test wallet in this browser | Nothing. One press on the landing page is enough |
| **Your Stellar wallet** | Varial (formerly Freighter), MetaMask, LOBSTR, xBull and more, through Stellar Wallets Kit | An approval for each signature |

The fingerprint account is OpenZeppelin's smart account, through Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit). Paying takes one touch. **Receiving takes none**, because the jar can only pay the account it was filled for. Your passkey is kept where your device keeps them, for example with Google, Apple or Windows, so signing in on another device that shares it finds the same account.

A contract account cannot pay network fees, so somebody has to do it. Most apps use a fee service. We do not: the service would see the secret of an incoming payment before the ledger does. Your browser makes a small second account that holds only test XLM and can never touch your dollars.

Somebody who started with a test wallet can move its money into a fingerprint account with one press.

## Link to it

Anyone with a Lightning address can put this on a page, and people with dollars on Stellar can pay it:

```
https://leyden-pay.vercel.app/app?code=refund@lnurl.mutinynet.com&amount=2
```

The link fills in the address and the dollars. The payer still sees the price and approves it.

## How the money is protected

Every Lightning invoice carries a hash. Paying the invoice gives back the 32-byte secret behind it, so that secret is the shop's receipt. The jar locks your dollars under the same hash.

```mermaid
sequenceDiagram
    autonumber
    participant You
    participant Jar as Jar on Stellar
    participant P as Provider
    participant Shop as Shop over Lightning
    You->>Jar: lock dollars under the invoice's hash
    P->>Jar: accept (promise to pay)
    P->>Shop: pay the invoice
    Shop-->>P: secret
    P->>Jar: claim with the secret
    Jar-->>P: dollars
    You->>You: SHA-256 of the secret equals the hash
```

| If | Then |
|---|---|
| The provider pays the shop | The secret opens the jar, and the dollars go to the provider only |
| The provider never promises | After two minutes anyone can send the dollars back, and they can only go to you |
| The Lightning payment fails | The provider gives the dollars back at once |
| The provider promises and then stops | The way back opens after 48 hours, well after any Lightning payment can still finish |
| Somebody guesses a secret | The contract checks it against the hash and nothing moves |

## Get paid from any Lightning wallet

Open **Receive** or the till under **Shop**, type an amount and show the code. Anyone with a Lightning wallet on Mutinynet can pay it, and the dollars land in your Stellar wallet. Your browser makes the secret and keeps it.

```mermaid
sequenceDiagram
    autonumber
    participant You
    participant P as Provider
    participant Jar as Jar on Stellar
    participant W as Any Lightning wallet
    You->>P: the hash of your secret
    P-->>You: an invoice for that hash
    W->>P: pays it, and the provider's node holds the payment
    P->>Jar: lock dollars for you under the same hash
    You->>Jar: claim with your secret
    Jar-->>You: dollars
    P->>W: take the held payment with the secret, now public
```

| If | Then |
|---|---|
| You open the jar | Your claim makes the secret public, and only then can the provider take the Lightning payment |
| You never open it | After five minutes the dollars go back to the provider, and only then does the Lightning payment go back to its payer |
| Nobody pays the code | It runs out after ten minutes and nothing moves |
| The held payment would run out too soon | It goes back before any dollars go into the jar |

The jar has no owner, no fee and no way to change its code. Its file was [built by a public workflow](https://github.com/mohamedwael201193/leyden/actions/workflows/release-contract.yml) from this repository.

<p align="center"><img src="docs/readme/paid.jpg" alt="A finished payment with its printed receipt" width="92%"></p>

## On chain

Real payments through the deployed jar and provider, on the Stellar test network and the Mutinynet Bitcoin test network.

| What | Transaction |
|---|---|
| A Lightning address that belongs to somebody else, paid with $1.01 | [47382752…](https://stellar.expert/explorer/testnet/tx/47382752b8f9297db03167d77b2aa4d586b523d32fce0c20fbf1c849d41c6dd0), and [their own service says it was paid](https://lnurl.mutinynet.com/verify/7e6e21897a2e5b5c8ac8748795f3bd2cb942118cfbc07342e1185f5922bb9d95/684054e582e385eb5537ac41f19f0ffdfe5a9659ef2909619425074865c3856e) |
| A shop paid from a fingerprint account, a contract account without a seed phrase | [2c7c8f78…](https://stellar.expert/explorer/testnet/tx/2c7c8f786c1374d82b323962b817bc5c924b6e5b38ecb6f323ce73866dd19000) |
| Dollars locked for two flat whites | [245a83d8…](https://stellar.expert/explorer/testnet/tx/245a83d841c927ac69a713fe68284e912de50c82b799921462b10e367377da75) |
| Provider promised | [803388c7…](https://stellar.expert/explorer/testnet/tx/803388c7032962bb167d1cda501c36158bd7162961fe46eac4e9355be6f6e3d1) |
| Shop paid, secret opened the jar, 10 seconds after the lock | [e439d0e9…](https://stellar.expert/explorer/testnet/tx/e439d0e90b24ac49157119cb372f8f849b1c2b879732970914c8a2c00c69179d) |
| Provider stayed silent, dollars locked | [300b681c…](https://stellar.expert/explorer/testnet/tx/300b681c49a7d8f76f378a4020ba607a8b0732be3a40250b9d6216b189e7b47c) |
| Two minutes later, dollars back with the payer | [726c279c…](https://stellar.expert/explorer/testnet/tx/726c279c5ec5c47d419cdad1e609449968b5345f33c2356cf74fc43cb1a52984) |
| Receiving: a Cashu wallet paid a $1 code, the provider's node held it and locked $1 for the receiver | [d44beda4…](https://stellar.expert/explorer/testnet/tx/d44beda456ba728f66c2742b7c0086e5eaa8f98cf62a8481ddf896f74f07f0f6) |
| The receiver's browser opened the jar with its secret, 7.9 seconds after the Lightning payment | [429c07ee…](https://stellar.expert/explorer/testnet/tx/429c07eed3eef730fb462188f006feec9956387ef4aa262467aa24411ceb375e) |
| Receiving, nobody claims: $1 locked for an account that never opened the jar | [d3036b3e…](https://stellar.expert/explorer/testnet/tx/d3036b3ef3fe8102940c40a2c2e4201c8e6081148fe6cb47cdf5bdadecb24517) |
| Five minutes later the dollars went back to the provider, and only then the Lightning payment went back to its payer | [477403cb…](https://stellar.expert/explorer/testnet/tx/477403cbc876fcfb7121f9b16e65664f689be45d2046e6fad3f5a63d1f483c84) |

The **[Provider, live](https://leyden-pay.vercel.app/app/provider)** page shows the latest finished payments and links each one.

## Check every claim in one command

You need Node 24 and pnpm 10 (`npm install --global pnpm@10`). No keys, no wallet, nothing to fill in. There are no submodules and nothing to build first.

```bash
git clone https://github.com/mohamedwael201193/leyden && cd leyden && pnpm install
pnpm verify          # 5 seconds
```

It reads the public networks only, never our server, and checks that

- the code on Stellar is, byte for byte, the file GitHub built from this source,
- every payment above moved exactly those dollars between exactly those accounts,
- each secret shown on Stellar has the SHA-256 of its Lightning invoice,
- in two of them the wallet service at the other end, which we do not run, says that the invoice was paid,
- each refund came after its deadline and went to the payer.

The [live workflow](https://github.com/mohamedwael201193/leyden/actions/workflows/live.yml) does this and both demos below every six hours, with new accounts.

Then make new payments of your own through the live provider:

```bash
pnpm demo            # 30 seconds: a new account pays a real test invoice
pnpm demo:receive    # 30 seconds: a new account receives a Lightning payment as dollars
pnpm demo --refund   # 2.5 minutes: the provider stays silent and the dollars come home
```

## Run it yourself

```bash
pnpm dev            # the site on http://localhost:5190, using the live provider
```

Checks:

```bash
pnpm typecheck && pnpm lint && pnpm test   # about a minute
cd contracts/jar && cargo test              # needs rustup, which fetches the pinned compiler
```

The [fresh clone workflow](https://github.com/mohamedwael201193/leyden/actions/workflows/clone.yml) does exactly these steps on Linux, macOS and Windows, after every push and every day.

CI also starts two real Lightning nodes on a private Bitcoin network and checks that a held payment survives a sudden stop: [`lightning/test/regtest.mjs`](lightning/test/regtest.mjs).

To be a provider yourself, follow [docs/PROVIDER.md](docs/PROVIDER.md): one image, one channel, about half an hour.

## Limits today

- **Test networks only.** Stellar testnet with Circle's test USDC, and Mutinynet, a public Bitcoin test network. Nobody has audited the code.
- **One provider**, run by us. If it is offline, nothing new can be paid, and open payments still come home after their deadline without it.
- **$0.50 to $25** for one payment, and $250 for all open payments together, in each direction.
- **No BOLT 12 offers.** They reveal their hash too late for a jar that is filled first.
- What a stranger can and cannot spoil is in [SECURITY.md](SECURITY.md).

## The parts

| Part | Folder |
|---|---|
| The jar, a Soroban contract | [`contracts/jar`](contracts/jar) |
| The provider: quotes, pays the shop, collects from the jar, receives for you, survives restarts | [`apps/provider`](apps/provider) |
| A small Lightning node with a local door | [`lightning`](lightning) |
| `@leyden/pay`, for any wallet: read an invoice, check a quote or an offer, lock, claim, follow, take back | [`packages/pay`](packages/pay) |
| The site and the app | [`apps/web`](apps/web) |

More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [SECURITY.md](SECURITY.md) and, for agents, [AGENTS.md](AGENTS.md).

## Licence

MIT. Photographs by Shixart1985 (CC BY 2.0) and Takeaway (CC BY-SA 3.0), from Wikimedia Commons. The USDC, Stellar and Bitcoin marks belong to their owners.
