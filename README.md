<p align="center">
  <a href="https://leyden-pay.vercel.app"><img src="docs/readme/banner.jpg" alt="Leyden. The shop wants bitcoin, you have dollars. A jar of dollars under a lock with the sign of Stellar, a card machine that says paid in bitcoin, and its receipt on the way to the lock" width="100%"></a>
</p>

<p align="center">
  <a href="https://leyden-pay.vercel.app"><img src="https://img.shields.io/badge/Live_app-open-FFD21F?style=for-the-badge&labelColor=17202B" alt="Live app"></a>
  <a href="https://github.com/mohamedwael201193/leyden/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/mohamedwael201193/leyden/ci.yml?branch=main&style=for-the-badge&label=Checks&labelColor=17202B" alt="Checks"></a>
  <a href="https://github.com/mohamedwael201193/leyden/actions/workflows/live.yml"><img src="https://img.shields.io/github/actions/workflow/status/mohamedwael201193/leyden/live.yml?branch=main&style=for-the-badge&label=Live%20payments&labelColor=17202B" alt="Live payments"></a>
  <a href="https://github.com/mohamedwael201193/leyden/actions/workflows/clone.yml"><img src="https://img.shields.io/github/actions/workflow/status/mohamedwael201193/leyden/clone.yml?branch=main&style=for-the-badge&label=Fresh%20clone&labelColor=17202B" alt="Fresh clone"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-8797A6?style=for-the-badge&labelColor=17202B" alt="MIT licence"></a>
</p>

<h3 align="center">The shop wants bitcoin. You have dollars.<br>Scan its Lightning code and pay with USDC on Stellar. A contract reads the shop's own signed bill, and only the shop's receipt opens your money.</h3>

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
| [Open a tab](https://leyden-pay.vercel.app/app/tab) and press **Buy the lines** | 40 s | A line of Franklin for every cent, about one a second. Then close it: two transactions for all of them |
| [Check it all now](https://leyden-pay.vercel.app/app/proof) | 30 s | Your own browser makes 68 checks on public networks, and never asks our provider. It says how many it could not make. Two wallet services do not answer browsers, so our site passes their answers on. `pnpm verify` asks them directly |
| `node scripts/judge.mjs` in a fresh clone | 10 min | 381 tests, new payments made on the spot, one table. [What it does](docs/CHECK.md) |

## Who it is for

Shops take bitcoin over Lightning, and dollars on Stellar cannot pay them. BTC Map counted [26,914 merchants worldwide](https://blog.btcmap.org/posts/2026-08/) in August 2026 who chose to. Square has switched it on for [more than a million sellers in the US](https://finance.yahoo.com/news/square-reaches-1-million-bitcoin-173000780.html), who get dollars unless they ask for bitcoin. How many of those are paid with it, nobody has published. Machines are next: [one public index](https://402index.io) lists 1,398 paid addresses at 170 hosts. We asked them all, 36 hosts answered with a Lightning invoice, and the contract read every one.

We know of no wallet that pays any of these from USDC on Stellar in one step. Today you sell on an exchange, send bitcoin to a second wallet and pay from there.

| Who | What they get |
|---|---|
| **An AI agent that holds USDC** | A tab: it buys from any web service that takes Lightning, by the cent, and can lose no more than what is on the tab |
| **A Stellar wallet** | A "pay Lightning" button. [The library](packages/pay) checks everything itself |
| Somebody who saves in USDC | Scan, approve once, and the shop has its bitcoin |
| A shop or freelancer paid from abroad | Their customer pays with a Lightning wallet, and the day ends in USDC |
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

**2. A tab for things that cost a cent.** One payment through the jar takes ten seconds and three transactions. So put a dollar, or any amount up to $25, on a [tab](contracts/tab) and sign for each thing you buy. A signature counts only together with the shop's own receipt: without it, the provider holds paper that is worth nothing. We bought [a hundred things](#live-runs) over Lightning, 0.6 seconds each. On Stellar that is two transactions and 27 bytes for each purchase. The fee is 1%, and at least 2 sats for each purchase.

<p align="center"><img src="docs/readme/tab-1440.jpg" alt="A slate that keeps count of small purchases, beside the lines that were bought" width="92%"></p>

**3. The Lightning app that you have can stay.** Many of them ask a wallet to pay through [Nostr Wallet Connect](https://nwc.dev). An open tab answers to that. Give the app a link, and it pays any Lightning invoice from your dollars on Stellar, without having heard of either. Your browser is the wallet, so the key never leaves it, and the contract keeps the limit. [A browser test](apps/web/e2e/stranger.e2e.ts) does it with the library of Alby, which is not ours: about two seconds for a payment, and more than what is on the tab is refused.

<p align="center"><img src="docs/readme/connect-1440.jpg" alt="A tab with a link for another Lightning app, as a code to scan, and what that app has bought" width="92%"></p>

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
| One oracle lies or stops | The [price guard](contracts/price) takes the middle one of three, and only if a second one agrees. Two that have both stopped do not beat the one that is awake |
| The provider of your tab disappears | You say so to the contract, and one hour later everything comes back |

**Eight thefts, sent to the ledger.** A wallet never sends a call that cannot work, so [a script](apps/provider/scripts/attacks-testnet.ts) has sent them on purpose. The ledger keeps them as failed transactions.

| Theft | The contract's reason | On the ledger |
|---|---|---|
| One letter of the shop's bill is another | `WrongChecksum` | [80796688…](https://stellar.expert/explorer/testnet/tx/80796688ef29c77bf306e21ba296662bab35371e5e624d7803152e63d38da379) |
| A tenth more than the market price | `TooExpensive` | [1aae0e17…](https://stellar.expert/explorer/testnet/tx/1aae0e174f53de1d6a6ac993e01e7beefa61b734f690ae419e2041dc2e0968d9) |
| A guess in place of the shop's secret | `WrongSecret` | [5281193b…](https://stellar.expert/explorer/testnet/tx/5281193b4c8eb6e3564c83351b256febb2ecc60d48e44ca5a95122ff1c471bdd) |
| The secret of a finished payment, once more | `Closed` | [06ca9657…](https://stellar.expert/explorer/testnet/tx/06ca96571a6dad4e96106f9f2572cb50bf03ad9c8b51f84fccbaec17b3de128d) |
| The dollars of a finished payment, back to the payer | `Closed` | [de455226…](https://stellar.expert/explorer/testnet/tx/de4552260ff8a083c5231ec7ad65e3f6130e1bc76003497eed080642199861f1) |
| A provider writes a larger amount on the payer's voucher | the signature is wrong | [7d9e2db4…](https://stellar.expert/explorer/testnet/tx/7d9e2db4131235fdea6aaec50a6bc53fbe1cc6c1233dadf0b1fab26de7d967d7) |
| A provider that has not paid the shop guesses its secret | `WrongSecret` | [37306aff…](https://stellar.expert/explorer/testnet/tx/37306affa7aacfa426b1b48515ecbc8861dab171e63e7c1cc8a349a39203299c) |
| The payer takes the dollars back while the provider still has time | `TooEarly` | [e3b36e27…](https://stellar.expert/explorer/testnet/tx/e3b36e2771488cae6e6a46abc2a1334b01f0ce3f1a0c890b73dbee4bd8a850c3) |

What we ourselves got wrong, and the test that guards each fault now: [**docs/FOUND.md**](docs/FOUND.md). What is still open, first of all two people who pay the same bill: [known limits](SECURITY.md#known-limits).

## Two more locks

- **An allowance for each day.** An AI agent or a child gets [a key](contracts/allowance) that can only pay Lightning bills, up to your limit. The contract keeps the limit, not our code. If the key is stolen, the thief can spend that limit again each day, until you take the key away.
- **A second, quantum-safe key.** A fingerprint account can want [two signatures](contracts/quantum), both made by the same touch. The second one is 5,261 bytes long. That is too much for one payment of a cent. A tab needs it only once, and then buys a hundred things. [Break the first key](https://leyden-pay.vercel.app/#keys) and see what the door does, or read [what the second one protects, and what not](https://leyden-pay.vercel.app/app/keys).

## Live runs

Our own scripts made every one of these with new accounts, on 26 December. The seconds are the ledger's, from the first transaction to the last. For the tab they are the buyer's, for one purchase.

| What happened | Seconds | Transactions |
|---|---|---|
| Paid **somebody else's Lightning address** $0.81, through a provider without a node | 10 | [pay](https://stellar.expert/explorer/testnet/tx/440213f734f31fa11c45cff19530ca0c3db427f713ea328a8664c471b7d5a631), [accept](https://stellar.expert/explorer/testnet/tx/44e233b3d9177af4e3cc15abb09de45eb1637dd3644b2bdd2354334c8ad8a96f), [claim](https://stellar.expert/explorer/testnet/tx/d91519c7ff28ad1430adb3a20c9fe7990a8a5925a5b629c30e4aeff32bde2d8a), [its own service says paid](https://lnurl.mutinynet.com/verify/7e6e21897a2e5b5c8ac8748795f3bd2cb942118cfbc07342e1185f5922bb9d95/3a06109d9ca4b824a9884d691fa80fb6b8332444dbf6dab6dd7563545308f6c4) |
| Paid **a shop** with a public Lightning wallet $1.51 | 20 | [pay](https://stellar.expert/explorer/testnet/tx/6144070751812bdb0e7a6b241093cc85ff9e6db3c63a7ce8b0c1e7640245f5c2), [accept](https://stellar.expert/explorer/testnet/tx/3efd5c0b735783310895c1f67fb94f0d11d93f31c4de2a4c44f42de183e9f1e6), [claim](https://stellar.expert/explorer/testnet/tx/6f975cbe4c69cbf227a413645dbef4e00461494917ad3cfca32a8c1c6ec5ea27), [the shop's wallet says paid](https://cashu.mutinynet.com/v1/mint/quote/bolt11/01a2b406-9a21-78d8-a301-3a4a4cc6100b) |
| **100 Lightning payments** from one tab, $0.59 together | 0.6 each, 1.9 at most | [open](https://stellar.expert/explorer/testnet/tx/e5b67c6695b978eeea777e818998fb1f4b7a67896bbd3cd6a0c98aa8e35fc758), [close](https://stellar.expert/explorer/testnet/tx/64f88a6f32b6ec1a24a948f7986111154a41bbaea631e7ab00d998f33a25dcc7), [all receipts](docs/evidence.json) |
| **Received** a Lightning payment as $1.00 on Stellar | 5 | [hold](https://stellar.expert/explorer/testnet/tx/3acc06019178b22f8eb7d7af84d4605e4dbc214359160829108745d9bb8a283f), [claim](https://stellar.expert/explorer/testnet/tx/cf894873e7d88228742827264ba993a46077ba890a13c40e0fa7ba4aa0ff0909), [the payer's wallet agrees](https://cashu.mutinynet.com/v1/melt/quote/bolt11/01a2b3a4-ae27-7b21-9e56-e6434be0154c) |
| **A key with $1.50 a day** paid $1.01 from an account that it does not own | 10 | [pay](https://stellar.expert/explorer/testnet/tx/6eefbb6410eba1964673b960f962ae8b453c767a310c2778b254c632aaa96df6), [accept](https://stellar.expert/explorer/testnet/tx/6d6682fc6afea92228cf6b7aa17bdb085db6e8c0673b6bc5131ae4bfc30db8a0), [claim](https://stellar.expert/explorer/testnet/tx/aa3eaf45a96577395fc864e01e26ebbd1ed29387fab451dccee7312a66433817) |
| **Two signatures**, the second quantum-safe, opened a tab with one touch |  | [open](https://stellar.expert/explorer/testnet/tx/5ee6efc769f7dfa6b4ee30dd05d4dba8257a5037d38eb2fb2d1e49ed778782c3) |
| **Nobody promised to pay, and the payer never came back.** The dollars went home anyway | 165 | [pay](https://stellar.expert/explorer/testnet/tx/84331aa771d6f49ab13feabf40eaef0ca2ac90c4be9f8073922d96436770813f), [refund](https://stellar.expert/explorer/testnet/tx/9e573448aa1677062f31cdc85a8d1922f9710c4eb51f54dca412074c514ef650) |

`pnpm verify` looks all of this up again, and [your browser can do it too](https://leyden-pay.vercel.app/app/proof).

## Why on Stellar

| Part of Stellar | What Leyden does with it |
|---|---|
| Contracts with `secp256k1_recover` and SHA-256 | Reads Bitcoin's own signatures and opens dollars with Lightning's own secret |
| Circle's USDC | The dollars, all the way |
| Smart accounts and passkeys (OpenZeppelin, Smart Account Kit) | An account in fifteen seconds, and keys with limits that a contract keeps |
| Three price oracles: Reflector, RedStone, Chainlink | The contract refuses a price more than 2.5% above the market. When the oracles are silent, the app says so and signs nothing |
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

An AI agent gets [five tools](packages/agent) over the Model Context Protocol: `allowance`, `read_invoice`, `pay_invoice`, `pay_address` and `buy_from_web`. The last one buys from services that answer "402 Payment Required", in both ways to say that over Lightning: L402 and the Machine Payments Protocol (MPP). The site prints the settings for it. `pnpm demo:agent` starts the real server with nothing but the key of a tab, and this is what comes back:

```
> buy_from_web  …/api/richard/29, at most $0.02
  "Many a little makes a mickle."  paid 20 sats, $0.0108, in 1.7 s
> buy_from_web  …/api/richard/30, at most $0.02
  "A small leak will sink a great ship."  paid 20 sats, $0.0108, in 0.6 s
> pay_address   refund@lnurl.mutinynet.com, $5
  refused: This costs $5.0502, and $0.9275 are left on the tab. Nothing was paid.
```

Anyone with a Lightning address can put a button on a page. No account, no key, no server:

```html
<script src="https://leyden-pay.vercel.app/button.js"></script>
<leyden-pay code="you@your-wallet.com" dollars="2"></leyden-pay>
```

When it is paid, the page gets a `paid` event with the shop's own receipt, and [the button](apps/web/public/button.js) has checked it. A server that asked its own wallet for the invoice compares `sha256(secret)` with the hash, and needs nobody's word. A plain link does it, too: `https://leyden-pay.vercel.app/app?code=refund@lnurl.mutinynet.com&amount=2`.

Another contract can build on it, too. The jar keeps a receipt for every bill that was paid through it, and `receipt(hash, node)` tells anybody who asks.

## Everything it does

| | Try it | Where it is |
|---|---|---|
| Pay an invoice, a Lightning address or an LNURL code, typed, pasted or scanned | [Pay](https://leyden-pay.vercel.app/app) | [`jar`](contracts/jar), [`usePay.ts`](apps/web/src/app/usePay.ts) |
| Pay from another Lightning app, over Nostr Wallet Connect | [Open a tab](https://leyden-pay.vercel.app/app/tab), then **Pay from another Lightning app** | [`nwc.ts`](apps/web/src/lib/nwc.ts) |
| Buy by the cent, from a tab | [Tab](https://leyden-pay.vercel.app/app/tab) | [`tab`](contracts/tab), [`tab.ts`](packages/pay/src/tab.ts) |
| A button for any web page, which gets the receipt | [Press it](https://leyden-pay.vercel.app/#wallets) | [`button.js`](apps/web/public/button.js) |
| Get paid over Lightning in USDC, with a till and a day's sales as CSV | [Receive](https://leyden-pay.vercel.app/app/receive), [Shop](https://leyden-pay.vercel.app/app/shop) | [`useReceive.ts`](apps/web/src/app/useReceive.ts), [`lightning`](lightning) |
| An account from a fingerprint or a face, a test wallet, or your own wallet | [First page](https://leyden-pay.vercel.app/app) | [`passkey.ts`](apps/web/src/lib/passkey.ts) |
| A quantum-safe second key | [Two keys](https://leyden-pay.vercel.app/app/keys) | [`quantum`](contracts/quantum) |
| A key with a limit for each day | [Allowance](https://leyden-pay.vercel.app/app/allowance) | [`allowance`](contracts/allowance) |
| An AI agent that pays and buys from the web | `pnpm demo:agent` | [`packages/agent`](packages/agent) |
| A price that three oracles agree on, checked by the contract | [Proof](https://leyden-pay.vercel.app/app/proof) | [`price`](contracts/price) |
| Any provider can join with a bond, and they compete for a payment | [Provider](https://leyden-pay.vercel.app/app/provider) | [`market.ts`](packages/pay/src/market.ts), [how to run one](docs/PROVIDER.md) |
| A provider without a Lightning node, from a little ecash | [Its status](https://leyden-provider.onrender.com/light/api/status) | [`light.ts`](apps/provider/src/light.ts) |
| Dollars that nobody has promised to pay for go home by themselves | [Rehearse it](https://leyden-pay.vercel.app/app?try=refund) | [`keeper.ts`](apps/provider/src/keeper.ts) |
| Look every claim up, and try to cheat | [Proof](https://leyden-pay.vercel.app/app/proof) | [`evidence.json`](docs/evidence.json), [`verify.ts`](apps/provider/scripts/verify.ts) |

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

- **381 tests**, among them every example of the Lightning specification, 2,000 random bills against another implementation and 36,000 random calls to the jar, checked after every single one.
- **The tests are tested.** [A tool](contracts/mutants.py) breaks the contracts in small ways, one at a time, and counts what the tests notice: 244 of 257. The other 13 change nothing or cannot be reached.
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
