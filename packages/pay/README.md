# @leyden/pay

Everything a Stellar wallet needs to pay any Lightning invoice with USDC, and to be paid from any Lightning wallet in USDC. Nobody holds the money on the way: it waits in a contract that only the Lightning payment's secret can open.

The library never trusts the provider's word. It reads the invoice itself, checks every quote and offer against a market price, and checks every receipt with SHA-256.

It is part of this repository and not on npm yet. `pnpm --filter @leyden/pay build` makes it ready to use.

## Set up

```ts
import { Jar, ProviderClient } from '@leyden/pay';

const provider = new ProviderClient('https://leyden-provider.onrender.com');
const jar = new Jar({
  rpcUrl: 'https://soroban-testnet.stellar.org',
  networkPassphrase: 'Test SDF Network ; September 2015',
  contract: 'CDXVI4WJ2ZOZGRMPJEUR6ZNEDY3NHJUSUZTYULUS4CZ2I2BQQE7SZBCD',
  token: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA', // Circle's test USDC
});
```

Take the contract and token addresses from your own build, never from the provider, so that a bad answer cannot send money elsewhere.

## Pay a Lightning invoice

```ts
import { checkQuote, checkReceipt, decodeInvoice } from '@leyden/pay';

const invoice = decodeInvoice(scannedCode);                 // amount, hash and expiry, read here
const quote = await provider.quote(invoice.text);
const check = checkQuote(invoice, quote, marketPrice);      // your own market price
if (!check.ok) throw new Error(check.problems.map((p) => p.message).join(' '));

const { xdr } = await jar.buildLock(wallet.address, quote);
await jar.sendLock(await wallet.sign(xdr));                 // the only signature
await provider.pay(quote.id, wallet.address);

for await (const payment of provider.follow(quote.hash)) {
  const secret = payment.steps.find((s) => s.name === 'shop_paid')?.secret;
  if (payment.state === 'claimed' && secret && (await checkReceipt(secret, quote.hash))) break; // paid, and proven
}
```

If the provider never promises, `jar.refund(hash, caller)` sends the dollars back once the deadline has passed. Anyone may send it, and the dollars can only go to the payer.

### From a contract account

A payer that is a contract account (`C...`), such as a passkey account, gives permission with its own signature, while an ordinary account sends the transaction and pays the fee:

```ts
const { xdr } = await jar.buildLock(account, quote, {
  feePayer: helper.publicKey(),                             // can pay fees, can never move the dollars
  signAuth: (entry) => kit.signAuthEntry(entry, { contextRuleIds: [0, 0] }),
});
```

The library checks that the permission covers exactly one lock and one transfer, before and after it is signed.

## Be paid from any Lightning wallet

```ts
import { checkOffer, newSecret, whyNotTake } from '@leyden/pay';

const { secret, hash } = await newSecret();                 // the secret stays here
const asked = { hash, stroops: '10000000', payee: wallet.address }; // $1.00
const offer = await provider.receive(asked);
const status = await provider.status();
const check = checkOffer(offer, asked, marketPrice, { nodeId: status.nodeId, contract, token });
if (!check.ok) throw new Error(check.problems.map((p) => p.message).join(' '));

show(offer.invoice);                                        // any Lightning wallet pays it

for await (const receipt of provider.followReceipt(hash)) {
  if (receipt.state !== 'locked') continue;
  const why = whyNotTake(await jar.readLock(hash), offer, await jar.now());
  if (why) throw new Error(why);
  const { xdr } = await jar.claim(secret, wallet.address);
  await jar.sendClaim(await wallet.sign(xdr));              // the dollars arrive with this claim
  break;
}
```

The provider takes the Lightning payment only with the secret your claim makes public. If you never claim, the dollars go back to the provider after the offer's `windowSeconds`, and only then does the Lightning payment go back to its payer.

## What is inside

| Export | Job |
|---|---|
| `decodeInvoice` | Reads a BOLT 11 invoice and checks its signature |
| `checkQuote`, `checkOffer` | Compare the provider's answer with the invoice, the request and a market price |
| `checkReceipt` | SHA-256 of the secret against the hash |
| `newSecret`, `whyNotTake` | Make a receiver's secret, and decide when the jar is safe to open |
| `Jar` | Builds `lock`, `claim` and `refund`, reads a lock, reads the ledger's clock |
| `ProviderClient` | Quotes, offers, payments and receipts, with live updates |

MIT licence.
