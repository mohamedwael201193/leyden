# Security

Leyden runs on test networks. **Nobody has audited it.** Please do not put real money into the jar.

Report a problem as a [GitHub issue](https://github.com/mohamedwael201193/leyden/issues). Only test money is at stake today.

## Who has to trust whom

| Person | What they rely on | What they do not have to trust |
|---|---|---|
| Payer | The jar's code, SHA-256, Stellar, and the site or wallet that builds the transaction. With a fingerprint account also OpenZeppelin's account contract | The provider, its price or its server |
| Receiver | The same, and that their browser keeps the secret until the claim | The provider, or the person who pays |
| Shop | Its own Lightning wallet | Leyden at all |
| Provider | Its own node, its database and the clock of both networks | The payer, the receiver or the shop |

The app checks what the provider says before anything is signed: the invoice's own signature and hash, a market price it fetched itself, the contract and token from its own build, and at the end the secret against the hash.

## What the jar guarantees

- Dollars can leave a lock in two ways only: to the payee with the secret before the deadline, or back to the payer.
- The contract reads the shop's bill itself. The payer signs for the bill, and nobody can tell the contract another amount, another shop or another date than the shop's own Lightning node has signed.
- With a limit from the payer it refuses a price too far above the market, which it works out from the bill and a public price oracle on Stellar.
- Nobody can stand in the way of a payment. Any number of people can have dollars in the jar for one bill, each with a provider of their own.
- A provider can collect only after it has promised on the ledger, and only for exactly the dollars it has seen. A tenth of the payment is tied from its bond meanwhile. If it breaks the promise, the payer gets the payment back and that tenth on top.
- A bill that is paid cannot be paid again through the jar.
- No owner, no fee, no upgrade, no pause.

## What an allowance guarantees

A key with an [allowance](contracts/allowance) can hand Lightning bills to the jar, up to a limit in each period, and can do nothing else with the account: no transfer, no approval, no other contract, no change of its own limit. With a list of shops it pays only bills that those Lightning nodes have signed. The price check of the jar cannot be switched off. Around the end of a period up to twice the limit can go in a short time. Without a list of shops, whoever has the key can write a bill to themselves, so the limit is the most that they can take.

## How the contracts were tested

- Every example of the Lightning specification, 2,000 random bills against another implementation, 300 bills with the other form of the signature, and one bill with every single letter changed in turn: [`bills.rs`](contracts/jar/src/test/bills.rs).
- 36,000 random calls in 600 short lives, checked after every single one against a small model, so that nobody has a cent too much or too little: [`random.rs`](contracts/jar/src/test/random.rs).
- One test for each rule and one for each attack that we could think of: [`test.rs`](contracts/jar/src/test.rs). Two AI reviewers that had no part in writing it attacked the design and the code. That is not an audit.

## Known limits

- **Two people who pay one bill in the same moment.** The shop's node takes only one of the two payments. An honest provider gives the other one its dollars back. A dishonest one could wait until the secret is public and collect for nothing. It has to have promised before the bill was paid, so this needs two payers within the same few seconds. A contract cannot have all three: open to every provider, impossible to block, and never two payments for one bill. We chose the first two.
- **A receipt is the shop's word.** It says that the shop's node has given out the secret of its bill. A shop knows its own secrets and could show one without being paid. Another contract should trust a receipt as much as it trusts the shop. It does not say who paid.
- **The contract does not read everything in a bill.** Feature bits and routes are the business of whoever sends the payment, and the app and the provider check them. Signet and Mutinynet write the same prefix, so the contract cannot tell them apart.
- **Two providers run today, and we run both.** Anybody can add one. If all are offline, nothing new can be paid, and open payments go back after their deadline. Nobody needs a provider's help for that. The app always takes ours first and shows the others only when asked, so a stranger's cheap offer cannot catch anybody by itself.
- **A provider without a Lightning node** keeps its bitcoin at a Cashu mint, and that mint could keep it. It also cannot say how long a Lightning payment may stay open. A payer and a shop who work together could hold one for more than 48 hours, take the refund and then settle. The loss is that provider's, never a payer's, and never more than its purse holds.
- **A held payment.** A shop that is also the payer can hold a Lightning payment open for up to 2.4 hours. A provider's bond covers ten times its size in open payments, $250 today. So somebody with test money can make a provider busy. See [what the provider risks](docs/ARCHITECTURE.md#what-the-provider-risks).
- **The price oracle** is Reflector's public feed. If it has no fresh price, the app says so and compares the price only by itself, with two exchanges.
- **The site's own reader.** Some Lightning addresses do not answer browsers, so the site fetches those public pages for the app ([`apps/web/api/ask.ts`](apps/web/api/ask.ts)). Whoever controls the site could swap an invoice there. They could also change the app itself, so this adds nobody new to trust.
- **The fingerprint account** is as safe as the passkey behind it. Lose every device that has the passkey, and the account is lost: there is no recovery contact yet. The account's contract comes from OpenZeppelin and has been audited in an earlier version. The kit that drives it has not been audited.
- **The fee account** of a fingerprint account keeps its key in the browser's storage. Whoever steals it can spend its test XLM and nothing else.
- **The test wallet** keeps its key in the browser's storage. It exists to try the app without an extension and only ever holds test money.
- **After 48 hours offline**, a provider that already paid a shop can lose that payment. The payer cannot lose in any case.

## Secrets in this repository

There are none. CI looks for keys and tokens on every push, and `.env` files are ignored.
