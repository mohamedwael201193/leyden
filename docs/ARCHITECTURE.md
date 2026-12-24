# How Leyden works

Leyden pays a Lightning invoice with dollars that live on Stellar. Nobody holds the payer's money on the way.

## The parts

| Part | Folder | Job |
|---|---|---|
| The jar | `contracts/jar` | A Stellar contract. It holds the payer's dollars until the shop's secret opens it |
| The provider | `apps/provider` | A program that quotes a price, pays the shop over Lightning and is repaid from the jar |
| The Lightning node | `lightning` | A small node that the provider talks to on the same machine |
| The library | `packages/pay` | Everything a wallet needs: read an invoice, check a quote, lock, follow and take money back |
| The web app | `apps/web` | The site, the pay app and the live dashboard |

## One payment

1. The app reads the invoice itself: amount, expiry and payment hash.
2. The provider sends a quote. It is valid for 60 seconds.
3. The app compares the quote with a market price that it fetched on its own.
4. The payer signs one transaction. `lock` moves the dollars into the jar under the payment hash.
5. The provider reads the lock from the chain, checks every field and calls `accept`.
6. The provider pays the invoice. The shop's node answers with the secret.
7. The provider calls `claim` with the secret and receives the dollars.
8. The app checks that SHA-256 of the secret equals the invoice's payment hash. That is the receipt.

## When something goes wrong

| What happens | Result |
|---|---|
| The provider never answers | After 2 minutes anyone can send the dollars back to the payer |
| The Lightning payment fails | The provider returns the dollars at once with `give_back` |
| The provider stops after accepting | It continues from its saved state when it starts again. The payer's final refund opens after 48 hours |
| The shop holds the payment open | The Lightning payment can stay open for at most 288 blocks on Mutinynet (2.4 hours), far less than 48 hours |

## Limits the provider keeps

- One payment is between $0.50 and $25.
- A payer can have one open payment at a time.
- The invoice must stay valid for at least 90 seconds after the quote.
- The provider never pays from its own database alone. It pays only after it has read the lock from the chain.
- The provider stops quoting when its two price sources differ by more than 0.5%.
- All promised payments that are not settled yet hold at most $100 together. Above that, new quotes wait.
- A payment view stays open for at most ten minutes, and one address can keep twelve open. The app reconnects by itself.

## What the provider risks

The payer's dollars are safe in every case above. The provider carries two risks of its own, and limits them:

- **A held payment.** Somebody who is both payer and shop can hold the Lightning payment open. If bitcoin rises by more than the 1% fee in that time, they release it and keep sats worth more than they paid. If it falls, the payment fails and their dollars come back. The provider limits this with the hold time (288 blocks on Mutinynet, 144 on mainnet), the $25 limit for one payment and the $100 limit for all open payments together. It cannot remove it fully, because the Lightning network allows any shop to hold a payment.
- **A late claim.** If the provider paid the shop and then stayed offline for 48 hours, the payer can take the dollars back. The provider would lose that payment. It keeps its state in a database and continues after every restart, so this needs two days of downtime.

Settings that matter on a public deployment: `TRUST_PROXY=1` behind a host's proxy, and a `VITE_RPC_URL` without a private key in it, because everything in the site's settings is public.

## The provider's HTTP interface

All amounts of dollars are strings in stroops of USDC (7 decimals). All times are Unix seconds.

`GET /api/status`

```json
{
  "network": "testnet",
  "lightning": "mutinynet",
  "ready": true,
  "reason": null,
  "contract": "C...",
  "provider": "G...",
  "token": "C...",
  "canSendSats": 842000,
  "height": 2412345,
  "price": { "usdPerBtc": "48411.20", "sources": ["coinbase", "kraken"], "at": 1798100000 },
  "limits": { "minStroops": "5000000", "maxStroops": "250000000", "acceptSeconds": 120, "refundSeconds": 172800, "quoteSeconds": 60, "feeBps": 100 },
  "totals": { "paid": 12, "returned": 2, "stroops": "482000000", "medianMs": 9400 }
}
```

`POST /api/quote` with `{ "invoice": "lntbs..." }`

```json
{
  "id": "q_...", "hash": "hex32", "sats": 8262, "stroops": "40400000", "feeStroops": "400000",
  "usdPerBtc": "48411.20", "expiresAt": 1798100060, "acceptSeconds": 120, "refundSeconds": 172800,
  "contract": "C...", "provider": "G...", "token": "C...", "memo": "Two flat whites"
}
```

Errors use a status code of 400 or 503 and `{ "error": "code", "message": "one plain sentence" }`. Codes: `bad_invoice`, `wrong_network`, `no_amount`, `too_small`, `too_large`, `expires_soon`, `already_used`, `not_ready`, `price_disagrees`, `busy_payer`.

`POST /api/pay` with `{ "quote": "q_...", "payer": "G..." }`. The app calls it after its lock is on the ledger. The provider then reads the lock. The answer is the payment object below. Calling it again is safe.

`GET /api/payments/:hash` returns the payment.

```json
{
  "hash": "hex32", "state": "locked", "sats": 8262, "stroops": "40400000", "payer": "G...", "memo": "...",
  "createdAt": 1798100000, "updatedAt": 1798100009,
  "steps": [ { "name": "locked", "at": 1798100001, "tx": "hash" }, { "name": "accepted", "at": 1798100005, "tx": "hash" }, { "name": "shop_paid", "at": 1798100007, "secret": "hex32", "routingFeeMsat": 1000 }, { "name": "claimed", "at": 1798100010, "tx": "hash" } ],
  "error": null
}
```

States: `quoted`, `locked`, `accepted`, `shop_paid`, `claimed`, `returning`, `returned`, `failed`.

`GET /api/payments/:hash/stream` sends the same object as server-sent events each time it changes.

`GET /api/payments?limit=20` returns the latest finished payments, newest first, without payer addresses.

`POST /api/shop/invoice` with `{ "sats": 8262 }` or `{ "stroops": "40000000" }` asks an independent Lightning wallet for a new invoice for the demo shop. The answer is `{ "invoice": "lntbs...", "check": "https://.../v1/mint/quote/bolt11/...", "wallet": "cashu.mutinynet.com" }`. The site forwards `/shop-wallet/:id` straight to that wallet, so the shop's answer never passes through the provider.

`POST /api/rehearsal` with `{ "invoice": "lntbs..." }` returns a quote marked `"silent": true`. The provider will not accept this one. It lets anyone see the two-minute refund with real test dollars.
