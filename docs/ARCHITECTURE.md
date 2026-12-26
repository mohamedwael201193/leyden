# How Leyden works

Leyden pays a Lightning invoice with dollars that live on Stellar, and turns a Lightning payment into dollars on Stellar. Nobody holds anyone's money on the way, in either direction.

## The parts

| Part | Folder | Job |
|---|---|---|
| The jar | `contracts/jar` | A Stellar contract. It reads the shop's bill, holds the payer's dollars until the shop's secret opens it, and keeps the list of providers with their bonds |
| The allowance | `contracts/allowance` | A policy for smart accounts: a key that can pay bills up to a limit, and nothing else |
| The provider | `apps/provider` | A program that quotes a price, pays the shop over Lightning and is repaid from the jar |
| The Lightning node | `lightning` | A small node that a provider can talk to on the same machine. A provider can also pay from ecash and have no node |
| The library | `packages/pay` | Everything a wallet needs: read an invoice, check a quote, lock, follow and take money back |
| The web app | `apps/web` | The site, the pay app and the live dashboard |

## One payment

1. The app reads the invoice itself: amount, expiry and payment hash. For a Lightning address or an LNURL code it first asks the shop's service for an invoice of the chosen amount, and checks that the answer fits.
2. The provider sends a quote. It is valid for 60 seconds.
3. The app compares the quote with a market price that it fetched on its own.
4. The payer signs one transaction. `pay` hands the contract the bill itself. The contract works out from the shop's signature which node made it, reads the amount and the time, compares the price with an oracle, and moves the dollars into the jar.
5. The provider reads the lock from the chain, checks every field, also that the bill was signed by the node that it is going to pay, and calls `accept` with the amount and the deadline that it has seen. A tenth of the amount is tied from its bond.
6. The provider pays the invoice. The shop's node answers with the secret.
7. The provider calls `claim` with the payer and the secret and receives the dollars. The contract keeps the secret as a receipt.
8. The app checks that SHA-256 of the secret equals the invoice's payment hash. That is the receipt.

## Receiving

The same jar works the other way round. The receiver's browser makes the secret and never sends it anywhere until the claim that pays the receiver.

1. The browser makes a 32-byte secret and sends only its hash, the amount in dollars and the receiver's account.
2. The provider's node makes a hold invoice for that hash. The receiver's browser checks it: its own hash, the provider's node, the amount and a market price.
3. Any Lightning wallet pays it. The node holds the payment and does not take it, because it does not know the secret.
4. The provider checks that the held payment lasts long enough, then calls `hold` with itself as payer and the receiver as payee, under the same hash, for 5 minutes.
5. The browser reads the lock from the ledger and calls `claim` with the secret. The jar pays the receiver.
6. The claim made the secret public. The provider reads it from the jar's event and takes the held payment.

| What happens | Result |
|---|---|
| Nobody pays the code | It runs out after 10 minutes. Nothing moves |
| The receiver does not claim in time | The provider calls `refund`. Only after the dollars are back on the ledger does the held payment go back to its payer |
| The held payment would run out too soon | The provider sends it back before any dollars go into the jar |
| Somebody else puts dollars under the same hash | Nothing. Each payer has a lock of their own, and the receiver opens the provider's |
| The Lightning node stops suddenly while it holds a payment | It finds the payment again in its own database. CI checks this with real nodes |
| The provider restarts in the middle | It continues from its saved state. It never locks twice, and never sends a payment back while its own lock could still be claimed |

The held payment lasts at least 144 blocks on Mutinynet (72 minutes) and 72 on mainnet. The provider counts only half of them, in case blocks come fast, and still needs the receiver's 5 minutes plus 10 minutes for its own claim. The worst case is a claim that lands while the provider is offline for longer than that. The receiver keeps the dollars, and the provider loses that one payment.

Open receipts hold at most the same $250 as open payments, and the provider offers only what it really holds in dollars.

## Accounts that open with a fingerprint

The payer or the receiver may be a contract account (`C...`). The site makes one with a passkey, from OpenZeppelin's smart account code (stellar-accounts v0.8.0).

1. The device makes the passkey. The site never sees more than its public key.
2. The account's address follows from the passkey's id, so no directory is needed. The kit's shared deployer signs only the birth of the account and is no part of it afterwards.
3. This browser makes two ordinary accounts on the side: one pays network fees from then on, the other buys the first test dollars and moves them in. Neither can touch the account.
4. To pay, the app simulates `pay`, checks that the permission is byte for byte the call that it has built, with that one transfer inside, and only then asks for the fingerprint. The signature covers this one permission and ends after about eight minutes. A second simulation, with the signature in place, measures the real cost.
5. To receive, no fingerprint is needed. `claim` pays the lock's payee, whoever sends it.
6. On another device the passkey names the account, and the ledger confirms the owner: the expected code, exactly one passkey as the owner, and nothing else except allowances that pay through our own jar. An account with a rule that we cannot read is left alone. Then the device's answer is checked against the public key on the ledger.

The fee account is on purpose not a service of ours. A service that sends the claim would learn the receiver's secret before the ledger does, and together with the provider it could take the Lightning payment without paying the receiver.

The code is in [`apps/web/src/lib/passkey.ts`](../apps/web/src/lib/passkey.ts) and [`webauthn.ts`](../apps/web/src/lib/webauthn.ts), and the library's part in [`packages/pay/src/ledger.ts`](../packages/pay/src/ledger.ts).

## How the contract reads a bill

`pay` and `read` take the text of a Lightning invoice (BOLT 11). [`bill.rs`](../contracts/jar/src/bill.rs) does what a careful wallet does, inside the contract:

1. It checks the checksum, the network and the amount in front of the border.
2. It walks through the fields. The payment hash, the payment secret and the description have to be there exactly once.
3. It hashes what the shop has signed and recovers the public key from the signature with `secp256k1_recover`. That key is the shop's Lightning node.
4. It returns the hash, the node, the amount, SHA-256 of the description, and when the bill was made and ends.

That costs about 4 million of the 400 million instructions that a transaction may use, and `pay` as a whole about 5 million. A bill has 300 to 500 letters. The longest one it reads has 4,096, and costs about 24 million.

Knowing the amount in satoshis and the amount in dollars, the contract can judge the price. It asks [the price guard](#the-price-of-bitcoin) and refuses more than the payer allows.

`receipt(hash, node)` returns the secret of a bill that has opened the jar, so that other contracts can act on it. What it proves and what it does not: [SECURITY.md](../SECURITY.md#known-limits).

## The price of bitcoin

One price feed can stop, be wrong or be bought. [`contracts/price`](../contracts/price) asks three that do not know each other, each in its own language: Reflector, RedStone and Chainlink. It drops every answer that is too old, takes the middle one of the rest, and answers only if a second feed is within one percent of it. So one liar changes nothing, and when all of them disagree there is no price. The guard speaks SEP-40 like any oracle, so the jar did not have to change for it. Its feeds are fixed for ever.

Reflector writes every five minutes and may be fifteen minutes old. The other two write when the price has moved, and at least once a day, so they may be 25 hours old.

## A tab

One payment through the jar takes three transactions, ten to twenty seconds and nearly a cent of network fees. [`contracts/tab`](../contracts/tab) is for everything that costs less than that. It is the first hop of a Lightning payment, made of a Stellar contract:

1. `open` puts dollars on a tab with one provider and names a fresh key.
2. For each purchase that key signs a voucher: "I have spent this much before, and this much more if you show the secret behind this hash." The hash is the one in the shop's bill.
3. The provider saves the voucher, pays the bill and gives the secret back. The next voucher counts that purchase as spent. The purchases go one after the other.
4. `close` pays the provider what the last voucher says and sends the rest back, in one transaction.

| If | Then |
|---|---|
| The provider does not pay the shop | It has no secret, and its voucher is worth nothing more than the one before |
| The payer's program forgets everything | The provider gives back the last voucher. The payer's own signature under it proves how much was spent |
| The provider hides a voucher | It loses that purchase itself |
| The payer wants the rest back at once | `hurry` gives the provider one hour to close. After that `refund` sends everything back |
| A Lightning payment is still on its way when the tab closes | Its dollars stay in the contract for two days. `claim` brings the secret, `give_back` says that the payment failed |
| The provider stops in the middle | It continues from its database. The node pays a bill once, however often it is asked |

The contract never sees the bills of a tab, only their hashes. So here the payer's own program has to read each bill before it signs, and the library does. The provider's side is in [`tabs.ts`](../apps/provider/src/tabs.ts), the payer's in [`tab.ts`](../packages/pay/src/tab.ts).

### Other Lightning apps

Many Lightning apps do not hold money themselves. They ask a wallet to pay, in sealed letters through a relay: Nostr Wallet Connect, NIP-47. The page with an open tab is such a wallet ([`nwc.ts`](../apps/web/src/lib/nwc.ts), [`connect.ts`](../apps/web/src/lib/connect.ts)). It makes two keys, one for itself and one for the link that the app gets, tells the relay what it can do (`get_info`, `get_balance`, `pay_invoice`, `lookup_invoice`) and answers each letter with a purchase from the tab and the shop's secret.

We could have answered from the provider's server, so that it works while the browser is closed. But then the provider would hold the key of a tab that only the payer may spend, and the tab would protect nobody any more. So the browser that made the link has to be open.

## A second key that is quantum-safe

A passkey signs with a curve. Its public key is on the ledger, and a large quantum computer could work out the private one. So the owner can add a key of another kind, ML-DSA-65, to the same rule of the account. OpenZeppelin's account then asks for both signatures. [`contracts/quantum`](../contracts/quantum) checks the second one with a function that Stellar has had since Protocol 30.

The key is made from 32 bytes that the passkey itself computes (the WebAuthn PRF extension), in the same touch that signs. It is never stored, and it is there on every device that shares the passkey. The account keeps only the 32 bytes of its SHA-256.

Not protected: open tabs and allowances (their own keys are of the old kind, and at risk is what is on them), the account that pays the fee, the issuer of the dollar, Stellar's validators and Lightning.

## Providers, bonds and the list

Anybody can call `open` with a web address and a bond of at least one dollar. `providers` lists them all, so a wallet needs no other directory. The first dollar stays for as long as the provider is on the list and stands behind nothing. The rest limits what a provider can promise: ten times the free part at once. `unbond` takes the free part out again, and `leave` ends it and returns everything.

A provider that promises and lets the deadline pass loses a tenth of the payment to the payer, whether the payer takes the dollars back or the provider sends them too late. It comes on top of the refund, in the same transaction. That can take 48 hours, because a Lightning payment that is under way cannot be called back sooner.

If the payer's account takes no dollars, `give_back` cannot work, and the provider would break its promise without a fault of its own. So there is `release`: it ends the promise and touches nothing of the payer's. The dollars wait in the jar, and `refund` sends them as soon as the account takes them.

If a provider stays silent, the payer takes the dollars back after two minutes (the app accepts no quote with more than three) and can hand the same bill to another one. The app asks our own provider first. The others show their prices when somebody asks for them, or when ours cannot pay.

## An allowance

[`contracts/allowance`](../contracts/allowance) is a policy for the same smart accounts. The owner approves it once, with a fingerprint. From then on a second key can pay bills from the account:

1. The key signs the call of `pay`. The account asks the policy.
2. The policy reads the bill with the same code as the jar. It cannot ask the jar, because the jar is waiting for this very answer.
3. It checks the limit for the period, the list of shops if there is one, and that the price check is on. It notes what the jar may take.
4. The transfer inside is allowed for exactly that amount, to exactly that jar, once, and only under the same signature as the bill. The contract has checked that signature itself a moment earlier, so it knows which one it is. A transfer that was signed on its own would only throw the dollars away.

Everything else that the key signs is refused. The contract also checks the signatures of such keys, so an account needs no further contract. `pnpm demo:allowance` plays the whole story with new accounts.

## A provider without a Lightning node

With `LIGHTNING_WALLET=ecash` a provider pays from a purse at a Cashu mint. The mint pays the shop's invoice and shows the secret. [`light.ts`](../apps/provider/src/light.ts) answers the same questions as a real node, and the engine does not know the difference. Two promises have to hold:

- **Asking twice never pays twice.** Each hash has one row in the database and one order at the mint. The row comes first, so two copies of the program cannot both begin.
- **"Failed" is final.** Before the provider says it, it trades the coins of that payment for new ones and asks the mint once more. A request that is still on its way somewhere is worth nothing then.

[`ecash.ts`](../apps/provider/src/ecash.ts) writes down what it asks the mint to sign before it asks, so an answer that gets lost can be fetched again. A mint that is only slow may sign after we have asked, so what it does not know yet is kept and asked for again. The mint may set 1% aside for the way, so such a provider has to charge at least that much. Such a provider cannot receive, and it cannot pay an invoice of its own mint, which settles in its books and shows no secret.

## When something goes wrong

| What happens | Result |
|---|---|
| The provider never answers | After 2 minutes anyone can send the dollars back to the payer, who can give the same bill to another provider. The app does it by itself, also after a reload. If the browser is closed, [the provider](../apps/provider/src/keeper.ts) does it 30 seconds later for every lock that names it. If both are gone, the dollars wait until somebody sends them home |
| The Lightning payment fails | The provider returns the dollars at once with `give_back` |
| The payer's account does not take them | The provider lets go with `release`. The dollars wait in the jar, and anyone can send them home once the account takes them |
| The provider stops after accepting | It continues from its saved state when it starts again. The payer's final refund opens after 5 hours (48 on the main network), with a tenth on top from the bond |
| Somebody else pays the same bill first | The contract refuses a new promise, and dollars that wait for one can go back at once |
| The shop holds the payment open | The Lightning payment can stay open for at most 288 blocks on Mutinynet (2.4 hours), half of the 5 hours that the promise lasts |

## Limits the provider keeps

- One payment is between $0.01 and $25. Each provider sets its own limits, and `/api/status` shows them.
- A payer can have one open payment at a time.
- The invoice must stay valid for at least 200 seconds after the quote: one minute for the quote, two for the promise, and a little more.
- The provider never pays from its own database alone. It pays only after it has read the lock from the chain.
- The provider stops quoting when its two price sources differ by more than 0.5%.
- All promised payments that are not settled yet hold at most $250 together. Above that, new quotes wait.
- A payment view stays open for at most ten minutes, and one address can keep twelve open. The app reconnects by itself.

## What the provider risks

The payer's dollars are safe in every case above. The provider carries two risks of its own, and limits them:

- **A held payment.** Somebody who is both payer and shop can hold the Lightning payment open. If bitcoin rises by more than the 1% fee in that time, they release it and keep sats worth more than they paid. If it falls, the payment fails and their dollars come back. The provider limits this with the hold time (288 blocks on Mutinynet, 144 on mainnet), the $25 limit for one payment and the $250 limit for all open payments together. It cannot remove it fully, because the Lightning network allows any shop to hold a payment.
- **A late claim.** If the provider paid the shop and then stayed offline for 5 hours (48 on the main network), the payer can take the dollars back. The provider would lose that payment. It keeps its state in a database and continues after every restart, so this needs five hours of downtime. A longer time would be kinder to the provider and worse for the payer, who waits.
- **A tab in a hurry.** For a tab it is one hour. The payer spends it, says `hurry`, and if the provider does not close the tab within the hour, everything comes back, also what the shops already have. The provider looks at its tabs every 30 seconds. `TAB_MAX_STROOPS` ($25) is the most that one tab can cost it. With real money, start lower and let something wake you when the provider stops.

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
  "canReceiveSats": 67000,
  "nodeId": "02...",
  "height": 2412345,
  "price": { "usdPerBtc": "48411.20", "sources": ["coinbase", "kraken"], "at": 1798100000 },
  "limits": { "minStroops": "5000000", "maxStroops": "250000000", "acceptSeconds": 120, "refundSeconds": 18000, "quoteSeconds": 60, "feeBps": 100 },
  "totals": { "paid": 12, "returned": 2, "stroops": "482000000", "medianMs": 9400, "received": 4, "receivedStroops": "40000000" },
  "demo": { "sats": 5600, "maxStroops": "20000000" }
}
```

`POST /api/quote` with `{ "invoice": "lntbs..." }`

```json
{
  "id": "q_...", "hash": "hex32", "sats": 8262, "stroops": "40400000", "feeStroops": "400000",
  "usdPerBtc": "48411.20", "expiresAt": 1798100060, "acceptSeconds": 120, "refundSeconds": 18000,
  "contract": "C...", "provider": "G...", "token": "C...", "memo": "Two flat whites"
}
```

Errors are `{ "error": "code", "message": "one plain sentence" }`. Status 400: `bad_invoice`, `wrong_network`, `no_amount`, `too_small`, `too_large`, `expires_soon`, `already_used`, `already_paid`, `busy_payer`, `bad_request`, `unknown_quote`, `wrong_payer`. Status 404: `not_found`. Status 429: `too_many_requests`. Status 503: `not_ready`, `price_disagrees`, `server_error`.

`POST /api/pay` with `{ "quote": "q_...", "payer": "G..." }`. The app calls it after its lock is on the ledger. The provider then reads the lock of that payer. The answer is the payment object below. Calling it again is safe.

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

**From a tab.** All four take `tab`, the tab's public key in hex. A refusal always comes before anything is paid.

- `POST /api/tab/price` with `{ "tab", "invoice" }` returns what this invoice costs: the market price, and 1% or two satoshis for the way, whichever is more.
- `POST /api/tab/buy` with `{ "tab", "invoice", "voucher" }` saves the voucher, pays the invoice and answers with the shop's secret. Asking again with the same voucher gives the same answer.
- `POST /api/tab/look` with `{ "tab", "at", "signature" }` returns the last voucher and its receipt. Only the tab's own key may look.
- `POST /api/tab/close` with a last voucher that buys nothing closes the tab and answers with the transaction.

`GET /api/richard/:line` belongs to the demo shop that sells single lines. It answers `402 Payment Required` with one Lightning invoice, written down the L402 way and the MPP way, and gives the line to whoever shows the invoice's secret.

`POST /api/shop/invoice` with `{ "sats": 8262 }` or `{ "stroops": "40000000" }` asks an independent Lightning wallet for a new invoice for the demo shop. There are two of them, and one steps in when the other does not answer. The answer is `{ "invoice": "lntbs...", "check": "https://.../v1/mint/quote/bolt11/...", "wallet": "cashu.mutinynet.com" }`. The site forwards `/shop-wallet/:id` straight to that wallet, so the shop's answer never passes through the provider.

`POST /api/receive` with `{ "hash": "<64 hex>", "stroops": "10000000", "payee": "G..." }` returns an offer: the hold invoice, its sats, the fee inside it, when it ends, how long the receiver has to claim, and the provider's node, contract and token. One account can have one open receipt.

`GET /api/receive/:hash` returns the receipt: `invoiced`, `held`, `locked`, `opened`, `settled`, `returning`, `returned`, `expired` or `failed`, with its steps and the time to claim by. `GET /api/receive/:hash/stream` sends it as server-sent events.

`POST /api/demo/pay` with `{ "hash": "<64 hex>" }` exists only on a test network. A demo customer pays that open receive code, up to $2, from ecash at a public mint. The ecash is what visitors paid the demo shop for coffee. The answer is `{ "check": "https://..." }`, where the mint itself tells what became of the payment and shows the secret it got as its receipt.

`POST /api/rehearsal` with `{ "invoice": "lntbs..." }` returns a quote marked `"silent": true`. The provider will not accept this one. It lets anyone see the two-minute refund with real test dollars.
