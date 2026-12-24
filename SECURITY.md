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
- One hash holds money once, ever. A used secret is public, so it can never open anything again.
- No owner, no fee, no upgrade, no pause.

Fourteen tests cover each rule. One more makes thousands of random calls in random order and checks after every single one that nobody has a cent too much or too little: [`contracts/jar/src/test/random.rs`](contracts/jar/src/test/random.rs).

## Known limits

- **A stranger can use up an invoice's hash.** Whoever sees an invoice before it is paid can lock a tiny amount under its hash, and then the real payer cannot use Leyden for that one invoice. Nobody loses money, and the shop's next invoice works. We chose this on purpose. If the jar allowed two locks under one hash, two people paying the same bill would both be charged, because the first payment makes the secret public.
- **One provider runs today.** If it is offline, nothing new can be paid, and open payments go back after their deadline. Nobody needs the provider's help for that.
- **A held payment.** A shop that is also the payer can hold a Lightning payment open for up to 2.4 hours, and open payments together are limited to $250 in each direction. So somebody with test money can make the provider busy. See [what the provider risks](docs/ARCHITECTURE.md#what-the-provider-risks).
- **The site's own reader.** Some Lightning addresses do not answer browsers, so the site fetches those public pages for the app ([`apps/web/api/ask.ts`](apps/web/api/ask.ts)). Whoever controls the site could swap an invoice there. They could also change the app itself, so this adds nobody new to trust.
- **The fingerprint account** is as safe as the passkey behind it. Lose every device that has the passkey, and the account is lost: there is no recovery contact yet. The account's contract comes from OpenZeppelin and has been audited in an earlier version. The kit that drives it has not been audited.
- **The fee account** of a fingerprint account keeps its key in the browser's storage. Whoever steals it can spend its test XLM and nothing else.
- **The test wallet** keeps its key in the browser's storage. It exists to try the app without an extension and only ever holds test money.
- **After 48 hours offline**, a provider that already paid a shop can lose that payment. The payer cannot lose in any case.

## Secrets in this repository

There are none. CI looks for keys and tokens on every push, and `.env` files are ignored.
