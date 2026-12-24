# Leyden

**Pay any Lightning code with Stellar dollars. Get paid from any Lightning wallet in Stellar dollars.**

Your dollars wait in a jar on Stellar. Only the shop's own receipt can open it. The other way round, only your own secret can.

<p align="center"><img src="docs/readme/landing.jpg" alt="The Leyden landing page: a glass jar of dollars and a card machine" width="92%"></p>

**[Try it](https://leyden-pay.vercel.app)** · [Provider, live](https://leyden-pay.vercel.app/app/provider) · [The jar on Stellar](https://stellar.expert/explorer/testnet/contract/CDXVI4WJ2ZOZGRMPJEUR6ZNEDY3NHJUSUZTYULUS4CZ2I2BQQE7SZBCD) · [Built in public](https://github.com/mohamedwael201193/leyden/releases/tag/jar-v1.0.0_contracts_jar_jar_pkg1.0.0_cli30.1.0)

## Try it in two minutes

1. Open **[leyden-pay.vercel.app](https://leyden-pay.vercel.app)** and press **Try it, no wallet**. You get a test account on Stellar with Circle's test USDC, in about ten seconds.
2. Buy **two flat whites**. The shop is a public Lightning test wallet that we do not run.
3. Watch your dollars go into the jar, the provider promise, the shop get paid and the jar open.
4. Press **Ask the shop**. Your browser asks the shop's own wallet whether it was paid.
5. Try **What if the provider disappears?** Nobody answers, and after two minutes your dollars come home.

You can also connect your own Stellar wallet, scan any Lightning code from the Mutinynet test network, or open the **Shop screen** on a second phone and pay it from the first.

<p align="center"><img src="docs/readme/phone.jpg" alt="Four phone screens: buy a coffee, the price, the jar filling, the shop's wallet says paid" width="92%"></p>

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

Open **Receive**, pick an amount and show the code. Anyone with a Lightning wallet on Mutinynet can pay it, and the dollars land in your Stellar wallet. Your browser makes the secret and keeps it.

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
| Dollars locked for two flat whites | [245a83d8…](https://stellar.expert/explorer/testnet/tx/245a83d841c927ac69a713fe68284e912de50c82b799921462b10e367377da75) |
| Provider promised | [803388c7…](https://stellar.expert/explorer/testnet/tx/803388c7032962bb167d1cda501c36158bd7162961fe46eac4e9355be6f6e3d1) |
| Shop paid, secret opened the jar, 13 seconds after the lock | [e439d0e9…](https://stellar.expert/explorer/testnet/tx/e439d0e90b24ac49157119cb372f8f849b1c2b879732970914c8a2c00c69179d) |
| Provider stayed silent, dollars locked | [300b681c…](https://stellar.expert/explorer/testnet/tx/300b681c49a7d8f76f378a4020ba607a8b0732be3a40250b9d6216b189e7b47c) |
| Two minutes later, dollars back with the payer | [726c279c…](https://stellar.expert/explorer/testnet/tx/726c279c5ec5c47d419cdad1e609449968b5345f33c2356cf74fc43cb1a52984) |
| Receiving: a Cashu wallet paid a $1 code, the provider's node held it and locked $1 for the receiver | [d44beda4…](https://stellar.expert/explorer/testnet/tx/d44beda456ba728f66c2742b7c0086e5eaa8f98cf62a8481ddf896f74f07f0f6) |
| The receiver's browser opened the jar with its secret, 7.9 seconds after the Lightning payment | [429c07ee…](https://stellar.expert/explorer/testnet/tx/429c07eed3eef730fb462188f006feec9956387ef4aa262467aa24411ceb375e) |
| Receiving, nobody claims: $1 locked for an account that never opened the jar | [d3036b3e…](https://stellar.expert/explorer/testnet/tx/d3036b3ef3fe8102940c40a2c2e4201c8e6081148fe6cb47cdf5bdadecb24517) |
| Five minutes later the dollars went back to the provider, and only then the Lightning payment went back to its payer | [477403cb…](https://stellar.expert/explorer/testnet/tx/477403cbc876fcfb7121f9b16e65664f689be45d2046e6fad3f5a63d1f483c84) |

The **[Provider, live](https://leyden-pay.vercel.app/app/provider)** page shows every finished payment and links each one.

## Run it yourself

You need Node 24 and pnpm 10.

```bash
git clone https://github.com/mohamedwael201193/leyden
cd leyden
pnpm install
pnpm dev            # the site on http://localhost:5190, using the live provider
```

Checks:

```bash
pnpm build && pnpm typecheck && pnpm lint && pnpm test
cd contracts/jar && cargo test          # needs Rust
```

To run your own provider, copy `apps/provider/.env.example` to `apps/provider/.env` and fill it in. The `Dockerfile` builds one image with the provider and its Lightning node.

## The parts

| Part | Folder |
|---|---|
| The jar, a Soroban contract | [`contracts/jar`](contracts/jar) |
| The provider: quotes, pays the shop, collects from the jar, receives for you, survives restarts | [`apps/provider`](apps/provider) |
| A small Lightning node with a local door | [`lightning`](lightning) |
| `@leyden/pay`, for any wallet: read an invoice, check a quote or an offer, lock, claim, follow, take back | [`packages/pay`](packages/pay) |
| The site and the app | [`apps/web`](apps/web) |

More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Licence

MIT. Photographs by Shixart1985 (CC BY 2.0) and Takeaway (CC BY-SA 3.0), from Wikimedia Commons. The USDC, Stellar and Bitcoin marks belong to their owners.
