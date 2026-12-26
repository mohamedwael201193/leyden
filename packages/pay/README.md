# @leyden/pay

Everything a Stellar wallet needs to pay a Lightning invoice or address with USDC, and to be paid from any Lightning wallet in USDC. Nobody holds the money on the way: it waits in a contract that only the Lightning payment's secret can open.

The library never trusts the provider's word. It reads the invoice itself, checks every quote and offer against a market price, and checks every receipt with SHA-256.

It is part of this repository and not on npm yet. `pnpm --filter @leyden/pay build` makes it ready to use.

## Set up

```ts
import { Jar, ProviderClient } from '@leyden/pay';

const provider = new ProviderClient('https://leyden-provider.onrender.com');
const jar = new Jar({
  rpcUrl: 'https://soroban-testnet.stellar.org',
  networkPassphrase: 'Test SDF Network ; September 2015',
  contract: 'CDVRH6GKGBICR2RRX6H62R37EEJR3KTDGBS3D2QD4NBQVAPZGXXQL2GZ',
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

const { xdr } = await jar.buildLock(wallet.address, quote, invoice.text);
await jar.sendLock(await wallet.sign(xdr));                 // the only signature
await provider.pay(quote.id, wallet.address);

for await (const payment of provider.follow(quote.hash)) {
  const secret = payment.steps.find((s) => s.name === 'shop_paid')?.secret;
  if (payment.state === 'claimed' && secret && (await checkReceipt(secret, quote.hash))) break; // paid, and proven
}
```

The payer signs for the shop's own bill, and the contract reads it again. `buildLock` also lets the contract compare the price with three oracles on Stellar, at most 2.5% above the market. Its answer has `fair: false` when they had no fresh price.

If the provider never promises, `jar.refund(hash, payer, caller)` sends the dollars back once the deadline has passed. Anyone may send it, and the dollars can only go to the payer, who can then give the same bill to another provider.

### Many small purchases from a tab

```ts
import { newTabSecret, TabDesk, tabId, TabWallet } from '@leyden/pay';

const desk = new TabDesk({ rpcUrl, networkPassphrase, token, contract: 'CCC3LOBZF234XBURTT6AILI4N7EQNCLWRRJCQIRQLU6PHSCXMEPN6ZPK' });
const secret = newTabSecret();                              // the tab's own key. Keep it until the tab is closed
const { xdr } = await desk.open(wallet.address, providerAddress, tabId(secret), 10_000_000n, 86_400); // $1 for a day
await desk.send(await wallet.sign(xdr));                    // the only transaction of the payer

const tab = new TabWallet({ contract, networkPassphrase, url: providerUrl, secret });
const { secret: receipt, seconds } = await tab.buy(invoiceText, 500_000n, marketPrice); // at most 5 cents
await tab.finish();                                         // the provider is paid, and the rest comes back
```

`buy` signs a voucher that counts only together with the secret of that invoice, checks the secret that comes back, and pays one purchase after the other. It needs no memory: `look` gets the last voucher from the provider and checks the payer's own signature under it. If the provider is gone, `desk.hurry` and, an hour later, `desk.refund` bring everything back.

### Ask everybody on the ledger

```ts
import { askMarket } from '@leyden/pay';

const { bids, others } = await askMarket(await jar.providers(), invoice, marketPrice);
bids[0]?.quote;                                             // the best honest price
others.map((o) => o.reason);                                // why the rest is not in the list
```

Anybody can be on that list. Show these prices to a person, and do not take the cheapest one by yourself: a provider that wins with a low price and then stays silent costs your user two minutes.

### From a contract account

A payer that is a contract account (`C...`), such as a passkey account, gives permission with its own signature, while an ordinary account sends the transaction and pays the fee:

```ts
const { xdr } = await jar.buildLock(account, quote, invoice.text, {
  feePayer: helper.publicKey(),                             // can pay fees, can never move the dollars
  signAuth: (entry) => kit.signAuthEntry(entry, { contextRuleIds: [0, 0] }),
});
```

The library compares the permission byte for byte with the call that it has built, arguments included, before and after it is signed. So the server that proposes it cannot slip in another amount, another bill or another provider.

### From an allowance

A contract account can let a second key pay bills, up to a limit, and nothing else. The owner signs `giveAllowance` once. After that the key pays by itself:

```ts
import { allowancePayer } from '@leyden/pay';

const key = { account, allowance, rule, secret };           // what the owner hands over
const ledger = async () => (await jar.server.getLatestLedger()).sequence;
const lock = await jar.buildLock(account, quote, invoice.text, allowancePayer(key, networkPassphrase, ledger));
(await jar.allowance(key))?.left;                           // stroops left in this period
```

A bill over the limit fails with `over_limit`, before anything is sent.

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
  const why = whyNotTake(await jar.readLock(hash, offer.provider), offer, await jar.now());
  if (why) throw new Error(why);
  const { xdr } = await jar.claim(secret, offer.provider, wallet.address);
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
| `Jar` | Builds payments, claims and refunds. Reads locks, receipts, providers, allowances and the ledger's clock, and shows what the contract reads in a bill |
| `askMarket` | Asks every provider on the ledger for its price |
| `giveAllowance`, `allowancePayer`, `endAllowance` | A key that can pay bills up to a limit |
| `ProviderClient` | Quotes, offers, payments and receipts, with live updates |

MIT licence.
