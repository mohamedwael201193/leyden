# Security

Leyden runs on test networks. **Nobody has audited it.** Please do not put real money into the jar.

Report a problem as a [GitHub issue](https://github.com/mohamedwael201193/leyden/issues). Only test money is at stake today.

## Who has to trust whom

| Person | What they rely on | What they do not have to trust |
|---|---|---|
| Everybody | Circle, who issues the dollar and can freeze any account that holds it, our contracts included. Nothing could leave them until Circle allows it again. That is so for everything that holds USDC | |
| Payer | The jar's code, SHA-256, Stellar, and the site or wallet that builds the transaction. With a fingerprint account also OpenZeppelin's account contract | The provider, its price or its server. The public server that shows the ledger can hide things, but it cannot change what is signed. It could say that the oracles are silent: then the app says so and asks again |
| Receiver | The same, and that their browser keeps the secret until the claim | The provider, or the person who pays |
| Shop | Its own Lightning wallet | Leyden at all |
| Provider | Its own node, its database and the clock of both networks. One without a node also relies on its mint, which keeps its bitcoin | The payer, the receiver or the shop |

The app checks what the provider says before anything is signed: the invoice's own signature and hash, a market price it fetched itself, the contract and token from its own build, and at the end the secret against the hash. A wallet gets its permission to sign from a public server. The library compares that permission, byte for byte, with the call that it has built itself, and signs nothing else.

## What the jar guarantees

- Dollars can leave a lock in two ways only: to the payee with the secret before the deadline, or back to the payer.
- The contract reads the shop's bill itself. The payer signs for the bill, and nobody can tell the contract another amount, another shop or another date than the shop's own Lightning node has signed.
- With a limit from the payer it refuses a price too far above the market, which it works out from the bill and three public price oracles on Stellar. The app always sets that limit. When the oracles have no fresh price it signs nothing, says why, and goes on only if the person still wants to.
- Nobody can use up a bill in the contract. Any number of people can have dollars in the jar for one bill, each with a provider of their own. What a stranger can do at a single provider is [below](#known-limits).
- A provider can collect only after it has promised on the ledger, and only for exactly the dollars it has seen. A tenth of the payment is tied from its bond meanwhile. If the promise is still open when the deadline comes, the payer gets the payment back and that tenth on top, whoever sends it. A provider that gives the dollars back before the deadline loses nothing, however long it took: a shop can hold a Lightning payment for hours, and the provider cannot help it.
- No payer can hold a provider to a promise. If the payer's account takes no dollars, the provider lets go with `release`, and the dollars wait in the jar until the account takes them.
- Once the jar has seen the secret of a shop's bill, nobody can promise for that bill any more. The limits of this are [below](#known-limits).
- One dollar of every bond stands behind nothing and stays until the provider leaves the list, so the list cannot be filled for nothing.
- No owner, no fee, no upgrade, no pause.

## What a tab guarantees

- The provider gets what the payer's key has signed for, and for the last purchase only together with the shop's secret. Everything else goes back to the payer.
- A voucher is good for one tab, one contract and one network. A key opens one tab and never a second, so an old voucher is never worth anything again.
- The payer never needs the provider to get the rest back: `hurry`, one hour, `refund`.
- A shop that holds a payment back gains nothing: its dollars stay in the contract until the secret is known or the time of the promise is over.
- No owner, no fee, no upgrade, no pause.

## What an allowance guarantees

A key with an [allowance](contracts/allowance) can hand Lightning bills to the jar, up to a limit in each period, and can do nothing else with the account: no approval, no other contract, no change of its own limit, and no transfer except the one that belongs to a bill and was signed in one piece with it. The price check of the jar cannot be switched off.

What a stolen key can cost is the limit, and around the end of a period up to twice the limit in a short time:

- Without a list, whoever has the key can write a bill to themselves. So it is worth its limit to a thief.
- A list names Lightning nodes. A shop with a node of its own is alone there. A shop that uses a wallet service shares its node with everybody at that service, so the list then protects against strangers elsewhere and not against them.
- Dollars that come back from a payment that failed do not fill the allowance up again before the next period.
- If a rule of the account names several keys, one of them is enough.

## How the contracts were tested

- Every example of the Lightning specification, 2,000 random bills against another implementation, 300 bills with the other form of the signature, and one bill with every single letter changed in turn: [`bills.rs`](contracts/jar/src/test/bills.rs).
- 36,000 random calls in 600 short lives, checked after every single one against a small model, so that nobody has a cent too much or too little: [`random.rs`](contracts/jar/src/test/random.rs).
- One test for each rule and one for each attack that we know of: [the jar](contracts/jar/src/test.rs), [the tab](contracts/tab/src/test.rs), [the price guard](contracts/price/src/test.rs), [the second key](contracts/quantum/src/test.rs) and [the allowance](contracts/allowance/src/test.rs), which is also tested with real signatures that the ledger's own code checks.
- AI reviewers that had no part in writing it attacked the jar, the allowance, the provider and the library. They found real holes. [What they found](docs/FOUND.md), and the test that guards each one now. A last review on 26 December read all five contracts and the main network script again. It found nothing critical and nothing serious, five things of medium weight and six small ones. What could be repaired is repaired, and the rest is in the list below. That is not an audit.

## Known limits

- **A bill that is paid twice.** A Lightning bill has one secret. Whoever has learned it from a first payment can keep a second one without paying the shop. That is so for every Lightning wallet, also without Stellar: any node on the way can do it. No contract can end it, because the secret proves that the shop was paid and not by whom. This is what protects a payer here:
  - For an address, a web service or the pay button, the app asks the shop for a new bill each time. Nobody else has ever seen it.
  - A scanned bill that is older than ten minutes is not paid before the person says that nobody has paid it. The library refuses it by default, in the jar and on a tab, so that no wallet forgets to ask. ([the test](packages/pay/test/jar.test.ts))
  - After a first payment through this jar nobody can promise for a second one, and dollars that wait go back at once. ([the test](contracts/jar/src/test.rs))
  - Our provider refuses a bill that it has paid before, and a copy that another node has signed.

  What is left: two people pay the same bill within ten minutes, and the second one does it through a dishonest provider that has learned the secret of the first. Lightning's newer bills, BOLT 12, are made for one payer each and end this. The contract does not read them yet.
- **A receipt is the shop's word.** It says that the shop's node has given out the secret of its bill. A shop knows its own secrets and could show one without being paid. Another contract should trust a receipt as much as it trusts the shop. It does not say who paid.
- **The contract does not read everything in a bill.** It refuses a bill whose hash, key or secret field has an unusual length, where the specification tells a reader to skip that field. Stricter is safe here: nothing is paid. Feature bits and routes are the business of whoever sends the payment, and the app and the provider check them. Signet and Mutinynet write the same prefix, so the contract cannot tell them apart.
- **One bill, one try at each provider.** A provider remembers a bill by its hash, as Lightning does. A stranger who tries it first, also with a copy that cannot be paid, uses it up there. The real payer then takes another provider or asks the shop for a new bill. No dollars are lost.
- **Two providers run today, and we run both.** Anybody can add one. If all are offline, nothing new can be paid, and open payments go back after their deadline. Nobody needs a provider's help for that. The app asks ours first. When ours cannot pay, it shows the best price of the others and says why. Nothing is paid before the person approves it.
- **A record says little.** The list shows how many promises a provider has broken since it joined. Leaving and joining again, or a new account, starts from zero. What counts is the bond.
- **A provider without a Lightning node** keeps its bitcoin at a Cashu mint, and that mint could keep it. It also cannot say how long a Lightning payment may stay open, so it asks its payers for more time: 26 hours here, enough for the 2,016 blocks that most nodes allow. If a mint allows more, a payer and a shop who work together could take the refund and then settle. The loss is that provider's and never a payer's: at most what its purse holds and a tenth of the open payments from its bond.
- **A receiver's last minute.** The claim shows the secret to the public. The library ends it before the deadline and asks for 45 seconds at least, so that it cannot fail with the secret in plain sight. The public server that passes it on sees the secret a few seconds before the ledger does. Before any of this the app asks the dollar's own contract whether the receiver's account can take dollars at all.
- **Long bills.** The contract reads bills of up to 4,096 letters. Longer ones, with more than about forty private routes, are valid on Lightning and are refused here.
- **A slow provider.** After its promise a provider has some time before it must have paid the shop or given the dollars back: 5 hours on the test network, twice as long as a Lightning payment can last there. Giving them back in that time costs it nothing, so it could wait to see where the price of bitcoin goes. Until 27 December this was 48 hours, for no good reason. On the main network, with its slower blocks, it is still 48. We do not punish slowness, because a payer and a shop who work together can cause it, and a fine would then be theirs to earn. The app says before each payment what the longest wait is, and a wallet can refuse a provider that asks for more than it likes.
- **A held payment.** A shop that is also the payer can hold a Lightning payment open for up to 2.4 hours on the test network, and for about a day on the main one. A provider's bond covers ten times its size in open payments, $250 today. So somebody with test money can make a provider busy. See [what the provider risks](docs/ARCHITECTURE.md#what-the-provider-risks).
- **The price oracles** are Reflector, RedStone and Chainlink. Two of them have to agree within one percent. If they do not, the app says so and compares the price only by itself, with two exchanges. If the quick one of them is awake and says something else than the other two, there is no price either. Two that lie together could make the contract accept a wrong price, and the app would still notice. An oracle that used up everything a transaction may use would stop the guard. Then the app says so, and allowances wait.
- **A tab is with one provider.** If it goes offline, nothing more can be bought from that tab, and the rest comes back an hour after the payer asks the contract for it. The contract does not see the bills of a tab, so the payer's own program has to read them. One purchase at a time. Somebody who learns the number of a tab before it is open can open a tiny one under it. Then the payer needs a new key and loses nothing.
- **The key of a tab** lies in the browser, or with the agent that got it. Whoever has it can spend what is on the tab, and nothing else.
- **A link for another app** is as good as the key of the tab, up to what is on it. Anybody who sees it can spend that until the link is taken back or the tab is closed. The payments happen in the browser that made the link, and only while it is open. The relay in between sees that two keys write to each other, and when, but not what. A request that waited there for more than a minute is not paid any more, and none is paid twice.
- **The button on other pages** gives the receipt only to the page that opened the payment, and the visitor sees its name before paying. What that page does in the visitor's browser can be faked by the visitor. So a shop that sends goods should compare the secret on its own server with an invoice from its own wallet.
- **The second key** is made by the passkey. Some devices cannot do that, and on them it cannot be added. If a passkey ever stops giving the same bytes, the account cannot be opened any more, just as when the passkey is lost.
- **The site's own reader.** Some Lightning addresses do not answer browsers, so the site fetches those public pages for the app ([`apps/web/api/ask.ts`](apps/web/api/ask.ts)). Whoever controls the site could swap an invoice there. They could also change the app itself, so this adds nobody new to trust.
- **The fingerprint account** is as safe as the passkey behind it. Lose every device that has the passkey, and the account is lost: there is no recovery contact yet. The account's contract comes from OpenZeppelin and has been audited in an earlier version. The kit that drives it has not been audited.
- **The fee account** of a fingerprint account keeps its key in the browser's storage. Whoever steals it can spend its test XLM and nothing else.
- **The test wallet** keeps its key in the browser's storage. It exists to try the app without an extension and only ever holds test money.
- **A provider that is offline** can lose what it has already paid to shops. In the jar that takes 5 hours here, and 48 on the main network. In a tab it takes one: the payer says `hurry`, and an hour later the contract gives everything back, at most $25 for each tab here. Ours looks at its tabs every half a minute. Whoever runs one with real money should be called when it stops. The payer cannot lose in any case.

## Secrets in this repository

There are none. CI looks for keys and tokens on every push, and `.env` files are ignored.
