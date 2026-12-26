<p align="center">
  <a href="https://leyden-pay.vercel.app"><img src="docs/readme/banner.svg" alt="Leyden: pay a Lightning code with Stellar dollars. A glass jar of dollars beside a card machine that says paid." width="100%"></a>
</p>

<p align="center">
  <a href="https://leyden-pay.vercel.app"><img src="https://img.shields.io/badge/Live_app-open-FFD21F?style=for-the-badge&labelColor=17202B" alt="Live app"></a>
  <a href="https://github.com/mohamedwael201193/leyden/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/mohamedwael201193/leyden/ci.yml?branch=main&style=for-the-badge&label=Checks&labelColor=17202B" alt="Checks"></a>
  <a href="https://github.com/mohamedwael201193/leyden/actions/workflows/live.yml"><img src="https://img.shields.io/github/actions/workflow/status/mohamedwael201193/leyden/live.yml?branch=main&style=for-the-badge&label=Live%20payments&labelColor=17202B" alt="Live payments"></a>
  <a href="https://github.com/mohamedwael201193/leyden/actions/workflows/clone.yml"><img src="https://img.shields.io/github/actions/workflow/status/mohamedwael201193/leyden/clone.yml?branch=main&style=for-the-badge&label=Fresh%20clone&labelColor=17202B" alt="Fresh clone"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-8797A6?style=for-the-badge&labelColor=17202B" alt="MIT licence"></a>
</p>

<h3 align="center">The shop gets bitcoin. You spend dollars on Stellar.<br>A contract reads the shop's own signed bill, and only the shop's receipt opens your money.</h3>

<p align="center">
  <b><a href="https://leyden-pay.vercel.app/app?start=guest">Pay for a coffee</a></b> &nbsp;·&nbsp;
  <b><a href="https://leyden-pay.vercel.app/app/tab">Buy by the cent</a></b> &nbsp;·&nbsp;
  <b><a href="https://leyden-pay.vercel.app/app/shop">Open a till</a></b> &nbsp;·&nbsp;
  <b><a href="https://leyden-pay.vercel.app/#read">Change a bill</a></b> &nbsp;·&nbsp;
  <b><a href="https://leyden-pay.vercel.app/app/proof">Try to cheat</a></b>
</p>

<p align="center"><img src="docs/readme/hero-live.gif" alt="A payment on the live site: the contract reads the shop's bill, dollars drop into the jar, the provider promises, the shop is paid and the receipt prints" width="92%"></p>

> [!IMPORTANT]
> Leyden runs on test networks: Stellar testnet with Circle's test USDC, and Mutinynet, a public Bitcoin test network. Nobody has audited it. Nothing here costs real money.

## Three minutes for a judge

No wallet, no account, no key. Every step sends real transactions on public test networks.

| Do this | Takes | What you should see |
|---|---|---|
| [Press **An espresso**](https://leyden-pay.vercel.app/app?start=guest), then **Put $1.51 in the jar** | 35 s | The contract reads the bill in colour, the shop is paid in about ten seconds. **Ask the shop** asks its own wallet, which is not ours |
| [Change one letter](https://leyden-pay.vercel.app/#read) of the bill | 5 s | The live contract refuses it |
| [Open a tab](https://leyden-pay.vercel.app/app/tab) and press **Start reading** | 40 s | A line of Franklin for every cent, about one a second. Then close it: two transactions for all of them |
| [Check it all now](https://leyden-pay.vercel.app/app/proof) | 30 s | Your own browser looks up 67 claims on public networks, and never asks our provider. Two wallet services do not answer browsers, so our site passes their answers on. `pnpm verify` asks them directly |
| `node scripts/judge.mjs` in a fresh clone | 10 min | 363 tests, new payments made on the spot, one table. [What it does](docs/CHECK.md) |

## Who it is for

Shops are switching bitcoin on, and dollars on Stellar cannot pay them. Square has enabled bitcoin for [more than a million sellers in the US](https://finance.yahoo.com/news/square-reaches-1-million-bitcoin-173000780.html), paid over Lightning. BTC Map counted [26,914 merchants worldwide](https://blog.btcmap.org/posts/2026-08/) in August 2026. Machines are next: [one public index](https://402index.io) lists 1,398 paid addresses at 170 hosts. We asked them all, 36 hosts answered with a Lightning invoice, and the contract read every one.

We know of no wallet that pays any of these from USDC on Stellar in one step. Today you sell on an exchange, send bitcoin to a second wallet and pay from there.

| Who | What they get |
|---|---|
| **An AI agent that holds USDC** | A tab: it buys from any web service that takes Lightning, by the cent, and can lose no more than what is on the tab |
| **A Stellar wallet** | A "pay Lightning" button. [The library](packages/pay) checks everything itself |
| Somebody who saves in USDC | Scan, approve once, and the shop has its bitcoin |
| A shop or freelancer paid from abroad | Any Lightning wallet pays, and the day ends in USDC |
| Whoever has some bitcoin to lend | 1% of every payment, for lending it for some seconds and carrying two risks. [What that earns and what it costs](docs/PROVIDER.md#is-it-worth-it). [A little ecash is enough](docs/PROVIDER.md#the-short-way-ecash) to begin |

Today this runs on test networks, so it cannot pay those tills yet. Nobody but us runs a provider yet either.

## What is new here

**1. The contract reads the bill.** A Lightning invoice is a bill that the shop's own node has signed. Other contracts are *told* what it says: a hash, an amount, a deadline. This one takes the bill itself. It recovers the shop's key from the signature, reads the amount and the time, and refuses a bill with one letter changed. It has read 36 real mainnet invoices from 29 Lightning nodes, all of them right. We searched for another contract that does this, also on other chains, and found none.

<table>
<tr>
<td width="50%"><img src="docs/readme/bill-1440.jpg" alt="A Lightning invoice in colours: the live contract has read its amount, its hash, its end and the node that signed it"></td>
<td width="50%"><img src="docs/readme/bill-refused-1440.jpg" alt="One letter changed: refused by the contract"></td>
</tr>
</table>

**2. A tab for things that cost a cent.** One payment through the jar takes ten seconds and three transactions. So put a dollar on a [tab](contracts/tab) and sign for each thing you buy. A signature counts only together with the shop's own receipt: without it, the provider holds paper that is worth nothing. We bought [a hundred things](#live-runs) over Lightning, 0.6 seconds each. On Stellar that is two transactions and 27 bytes for each purchase. The fee is 1%, and at least 2 sats for each purchase.

<p align="center"><img src="docs/readme/tab-1440.jpg" alt="A slate that keeps count of small purchases, beside the lines that were bought" width="92%"></p>

## How a payment works

Paying a Lightning invoice gives back the 32-byte secret behind its hash. That secret is the shop's receipt, and here it is also the key of the jar.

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
    Note over Jar: reads the shop's signature, amount and time, and asks three oracles about the price
    P->>Jar: accept, within two minutes, with a bond behind it
    P->>Shop: pay the invoice
    Shop-->>P: secret
    P->>Jar: claim(secret)
    Jar-->>P: dollars
    Note over You,Shop: sha256(secret) = the hash in the bill, or the jar stays shut
    end
```

Getting paid is the same jar turned round: your browser makes the secret, the provider's node holds the Lightning payment, and your claim is what lets the provider keep it. The [till](https://leyden-pay.vercel.app/app/shop) does that for shops.

## No owner, no fee, no upgrade

No contract has an owner, takes a fee, can be paused or changed. Dollars leave the jar in two ways only: to whoever shows the shop's secret, or back to the payer.

| If | Then |
|---|---|
| The provider never promises | After two minutes anyone can send the dollars back, and only to you. The app does it by itself. If you have closed it, the provider's server does |
| It promises and then stops | After 48 hours they come back with a tenth on top, out of its bond |
| The Lightning payment fails | The provider gives them back at once |
| One oracle lies or stops | The [price guard](contracts/price) takes the middle one of three, and only if a second one agrees |
| The provider of your tab disappears | You say so to the contract, and one hour later everything comes back |

**Eight thefts, sent to the ledger.** A wallet never sends a call that cannot work, so [a script](apps/provider/scripts/attacks-testnet.ts) has sent them on purpose. The ledger keeps them as failed transactions.

| Theft | The contract's reason | On the ledger |
|---|---|---|
| One letter of the shop's bill is another | `WrongChecksum` | [70692551…](https://stellar.expert/explorer/testnet/tx/706925512d891acf21e41205665d53730be1c889603aa8c1e04a306921807e5f) |
| A tenth more than the market price | `TooExpensive` | [27e1fc3a…](https://stellar.expert/explorer/testnet/tx/27e1fc3abdc6b7a0d6d98599bac907e579af69d87fe1a235ae92ff8331e9f41e) |
| A guess in place of the shop's secret | `WrongSecret` | [12adad4b…](https://stellar.expert/explorer/testnet/tx/12adad4bd3eafadd7f9d292945e33d7eddeca77d64f58e6ffcda05c59f6b163d) |
| The secret of a finished payment, once more | `Closed` | [5f7244da…](https://stellar.expert/explorer/testnet/tx/5f7244daedf6d38fbb096e2b0b0ec054628a214864a8be8971c630ba6c481a88) |
| The dollars of a finished payment, back to the payer | `Closed` | [40b10727…](https://stellar.expert/explorer/testnet/tx/40b10727ba2337fc74733c291b29f4c55a2583d1c4a8776bb878e71fafe0ee1f) |
| A provider writes a larger amount on the payer's voucher | the signature is wrong | [edd59818…](https://stellar.expert/explorer/testnet/tx/edd59818cdab2df5c83740496268621b4a4a6a38e9e5b8ecbbe91c2856bd5f1e) |
| A provider that has not paid the shop guesses its secret | `WrongSecret` | [c7dd6fb0…](https://stellar.expert/explorer/testnet/tx/c7dd6fb071375add94510d3818b4ad2262aabd30d6468906dad9dc79fda32e5e) |
| The payer takes the dollars back while the provider still has time | `TooEarly` | [da177e69…](https://stellar.expert/explorer/testnet/tx/da177e69d3c985496ec09612fa74efe283155bc36f93da9216b7404bdb8defb1) |

What we ourselves got wrong, and the test that guards each fault now: [**docs/FOUND.md**](docs/FOUND.md). What is still open, first of all two people who pay the same bill: [known limits](SECURITY.md#known-limits).

## Two more locks

- **An allowance for each day.** An AI agent or a child gets [a key](contracts/allowance) that can only pay Lightning bills, up to your limit. The contract keeps the limit, not our code. If the key is stolen, the thief can spend that limit again each day, until you take the key away.
- **A second, quantum-safe key.** A fingerprint account can want [two signatures](contracts/quantum), both made by the same touch. The second one is 5,261 bytes long. That is too much for one payment of a cent. A tab needs it only once, and then buys a hundred things. [What it protects, and what not](https://leyden-pay.vercel.app/app/keys).

## Live runs

| What happened | Seconds | Transactions |
|---|---|---|
| Paid **somebody else's Lightning address** $0.81, through a provider without a node | 10 | [pay](https://stellar.expert/explorer/testnet/tx/663c21e5d1d1a4bc53e90eb404de77fdbcc756f43fb60d175c31ebd664ed9e31), [accept](https://stellar.expert/explorer/testnet/tx/0921f9bf231462592e95152b38234128015ef4265765b54edf0e1584aeb53318), [claim](https://stellar.expert/explorer/testnet/tx/7845d5f437eed44a0f20e259e18e720f89681808acc8c20398fc935dafe70b28), [its own service says paid](https://lnurl.mutinynet.com/verify/7e6e21897a2e5b5c8ac8748795f3bd2cb942118cfbc07342e1185f5922bb9d95/bcb4f801919a632388d450ee0f1ba056f0fbf02dda3b00670d8c31d162259b29) |
| Paid **a shop** with a public Lightning wallet $1.51 | 10 | [pay](https://stellar.expert/explorer/testnet/tx/ecb658f6e70221274817dfb017e0f3ac35629dfa43f001fdcd4acf9d7c8cb1f3), [accept](https://stellar.expert/explorer/testnet/tx/011b1fabdc918f2447f2ad1788612f8496e5e458ea977ecdb56f956316b7cdf7), [claim](https://stellar.expert/explorer/testnet/tx/4794db0144106f816d60116e0076359b95ae8b523b9795fa4019e426e1868664) |
| **100 Lightning payments** from one tab, $0.59 together | 0.6 each, 1.9 at most | [open](https://stellar.expert/explorer/testnet/tx/e5b67c6695b978eeea777e818998fb1f4b7a67896bbd3cd6a0c98aa8e35fc758), [close](https://stellar.expert/explorer/testnet/tx/64f88a6f32b6ec1a24a948f7986111154a41bbaea631e7ab00d998f33a25dcc7), [all receipts](docs/evidence.json) |
| **Received** a Lightning payment as $1.00 on Stellar | 5 | [hold](https://stellar.expert/explorer/testnet/tx/4098fe76851d9fb07fdd8a0f3b8fa41e9fee0d4b9d6e490be8235b5834bb9b2e), [claim](https://stellar.expert/explorer/testnet/tx/8d43059769b8f072687d35d3bfdf98225e0252ea633f9767eba0fde39642c9a2), [the payer's wallet agrees](https://cashu.mutinynet.com/v1/melt/quote/bolt11/01a2b12e-8149-75d1-a96c-d45d8bbd3093) |
| **A key with $1.50 a day** paid $1 from an account that it does not own | 10 | [pay](https://stellar.expert/explorer/testnet/tx/e80c51c8e12d9d4064b8bacb74bc639ed774cd8b2f9626168bdc45161b65c943), [accept](https://stellar.expert/explorer/testnet/tx/aa38416efaf302f2e2ce566e4bcc7c004a8115785eb75df289509a05c916ece7), [claim](https://stellar.expert/explorer/testnet/tx/94249110fa36f65dcfa9f4cd3f440703bd622bde8a03df36246aced5295569f6) |
| **Two signatures**, the second quantum-safe, opened a tab with one touch |  | [open](https://stellar.expert/explorer/testnet/tx/5ee6efc769f7dfa6b4ee30dd05d4dba8257a5037d38eb2fb2d1e49ed778782c3) |
| **Nobody promised to pay, and the payer never came back.** The dollars went home anyway | 174 | [pay](https://stellar.expert/explorer/testnet/tx/ed621e5b994ba0ed899da6ba1816ee5813bde948a2586416f993992bbc90704d), [refund](https://stellar.expert/explorer/testnet/tx/39e3a22484ef229b1770f615419cdac1d717bd3bb7719f2ca130a48511b98626) |

`pnpm verify` looks all of this up again, and [your browser can do it too](https://leyden-pay.vercel.app/app/proof).

## Why on Stellar

| Part of Stellar | What Leyden does with it |
|---|---|
| Contracts with `secp256k1_recover` and SHA-256 | Reads Bitcoin's own signatures and opens dollars with Lightning's own secret |
| Circle's USDC | The dollars, all the way |
| Smart accounts and passkeys (OpenZeppelin, Smart Account Kit) | An account in fifteen seconds, and keys with limits that a contract keeps |
| Three price oracles: Reflector, RedStone, Chainlink | Nobody can charge far above the market |
| ML-DSA in Protocol 30 | The second key of an account |
| The [Stellar Registry](https://testnet.rgstry.xyz/contracts/unverified/leyden-jar) | All five contracts have a name there, so other contracts can import them: `unverified/leyden-jar` and its neighbours |
| Fast and cheap ledgers | A provider can promise in public before it pays |

## What is real, what is test

| Real and live | Test, or ours |
|---|---|
| The contracts and every transaction linked here | All money: test USDC and Mutinynet sats |
| The Lightning node, its channel and its payments | Both providers are run by us |
| The wallets of the coffee shop and of the public address, run by other people | The coffee shop and the shop that sells lines are demos. Their invoices and payments are not |
| The prices, from two exchanges and three oracles | Most payments so far are our own tests |

**Not done yet.** No payment on the main network: [the script](apps/provider/scripts/mainnet.ts) is written and was rehearsed on testnet. No audit. The library is not on npm. There is no recovery contact for a lost passkey. BOLT 12 offers do not work, because they show their hash too late for a jar that is filled first.

## Build with it

```ts
const invoice = decodeInvoice(scannedCode);               // read here, not by a server
const quote = await provider.quote(invoice.text);
const check = checkQuote(invoice, quote, marketPrice);    // your own market price
if (!check.ok) throw new Error(check.problems[0].message);

const { xdr } = await jar.buildLock(wallet.address, quote, invoice.text);
await jar.sendLock(await wallet.sign(xdr));               // the only signature
```

An AI agent gets [five tools](packages/agent) over the Model Context Protocol: `allowance`, `read_invoice`, `pay_invoice`, `pay_address` and `buy_from_web`. The site prints the settings for it. `pnpm demo:agent` starts the real server with nothing but the key of a tab, and this is what comes back:

```
> buy_from_web  …/api/richard/29, at most $0.02
  "Many a little makes a mickle."  paid 20 sats, $0.0108, in 1.7 s
> buy_from_web  …/api/richard/30, at most $0.02
  "A small leak will sink a great ship."  paid 20 sats, $0.0108, in 0.6 s
> pay_address   refund@lnurl.mutinynet.com, $5
  refused: This costs $5.0502, and $0.9275 are left on the tab. Nothing was paid.
```

Anyone with a Lightning address can put a link on a page:

```
https://leyden-pay.vercel.app/app?code=refund@lnurl.mutinynet.com&amount=2
```

| Folder | What is in it |
|---|---|
| [`contracts/jar`](contracts/jar) | Reads bills, holds dollars, keeps the list of providers and their bonds |
| [`contracts/tab`](contracts/tab) | Many small purchases, two transactions |
| [`contracts/allowance`](contracts/allowance), [`price`](contracts/price), [`quantum`](contracts/quantum) | A key that can only pay bills, the price that three oracles agree on, the second key |
| [`apps/provider`](apps/provider), [`lightning`](lightning) | Pays the shop and survives restarts, with a small Lightning node in Rust or without one |
| [`packages/pay`](packages/pay), [`packages/agent`](packages/agent) | The library, and the server for AI agents |
| [`apps/web`](apps/web) | The site and the app. [A tour in pictures](docs/TOUR.md) |

How it all fits together, and what happens when anything stops half way: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). For people and tools in a hurry: [AGENTS.md](AGENTS.md).

## How it is tested

- **363 tests**, among them every example of the Lightning specification, 2,000 random bills against another implementation and 36,000 random calls to the jar, checked after every single one.
- **The tests are tested.** [A tool](contracts/mutants.py) breaks the contracts in small ways, one at a time, and counts what the tests notice: 239 of 252. The other 13 change nothing or cannot be reached.
- **The live site is tested too.** Every six hours [new accounts](https://github.com/mohamedwael201193/leyden/actions/workflows/live.yml) pay, sell, buy from a tab and try to cheat on the live site.
- **The code on Stellar is this code.** GitHub [builds the contracts in public](https://github.com/mohamedwael201193/leyden/releases), and `pnpm verify` compares them byte for byte.

## Where each criterion is answered

| Criterion | Look at |
|---|---|
| **Working product** | [Pay for a coffee](https://leyden-pay.vercel.app/app?start=guest), [live runs](#live-runs), [one command](docs/CHECK.md) |
| **Innovation** | [What is new here](#what-is-new-here) |
| **Market fit** | [Who it is for](#who-it-is-for) |
| **Code quality** | [How it is tested](#how-it-is-tested), [what we got wrong](docs/FOUND.md), [SECURITY.md](SECURITY.md) |

MIT. Photographs by Shixart1985 (CC BY 2.0) and Takeaway (CC BY-SA 3.0), from Wikimedia Commons. The words of Benjamin Franklin are from Project Gutenberg. The USDC, Stellar and Bitcoin marks belong to their owners.

<p align="center"><sub>Leyden · named after the Leyden jar of 1745, the first thing that could hold a charge</sub></p>
