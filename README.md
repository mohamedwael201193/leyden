<p align="center">
  <a href="https://leyden-pay.vercel.app"><img src="docs/readme/banner.svg" alt="Leyden: pay any Lightning code with Stellar dollars. A glass jar of dollars beside a card machine that says paid." width="100%"></a>
</p>

<p align="center">
  <a href="https://leyden-pay.vercel.app"><img src="https://img.shields.io/badge/Live_app-open-FFD21F?style=for-the-badge&labelColor=17202B" alt="Live app"></a>
  <a href="https://github.com/mohamedwael201193/leyden/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/mohamedwael201193/leyden/ci.yml?branch=main&style=for-the-badge&label=Checks&labelColor=17202B" alt="Checks"></a>
  <a href="https://github.com/mohamedwael201193/leyden/actions/workflows/live.yml"><img src="https://img.shields.io/github/actions/workflow/status/mohamedwael201193/leyden/live.yml?branch=main&style=for-the-badge&label=Live%20payments&labelColor=17202B" alt="Live payments"></a>
  <a href="https://github.com/mohamedwael201193/leyden/actions/workflows/clone.yml"><img src="https://img.shields.io/github/actions/workflow/status/mohamedwael201193/leyden/clone.yml?branch=main&style=for-the-badge&label=Fresh%20clone&labelColor=17202B" alt="Fresh clone"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-8797A6?style=for-the-badge&labelColor=17202B" alt="MIT licence"></a>
</p>

<h3 align="center">Pay any Lightning code with dollars on Stellar.<br>The contract reads the shop's own signed bill, and only the shop's receipt opens it.</h3>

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

No wallet, no account, no key. Every step happens on the real networks.

| Do this | Takes | What you should see |
|---|---|---|
| [Press **An espresso**](https://leyden-pay.vercel.app/app?start=guest), then **Put it in the jar** | 25 s | The contract reads the bill in colour, the shop is paid in about ten seconds. **Ask the shop** asks its own wallet, which is not ours |
| [Change one letter](https://leyden-pay.vercel.app/#read) of the bill | 5 s | The live contract refuses it |
| [Open a tab](https://leyden-pay.vercel.app/app/tab) and press **Start reading** | 40 s | A line of Franklin for every cent, about one a second. Then close it: two transactions for all of them |
| [Check it all now](https://leyden-pay.vercel.app/app/proof) | 30 s | Your own browser looks up 67 claims on public networks, and never asks our server |
| `node scripts/judge.mjs` in a fresh clone | 6 to 10 min | 351 tests, new payments made on the spot, one table. [What it does](docs/CHECK.md) |

## What is new here

**1. The contract reads the bill.** A Lightning invoice is a bill that the shop's own node has signed. Other contracts are *told* what it says: a hash, an amount, a deadline. This one takes the bill itself. It recovers the shop's key from the signature, reads the amount and the time, and refuses a bill with one letter changed. It has read 36 real mainnet invoices from 29 Lightning nodes, all of them right. We searched for another contract that does this, also on other chains, and found none.

<table>
<tr>
<td width="50%"><img src="docs/readme/bill-1440.jpg" alt="A Lightning invoice in colours: the live contract has read its amount, its hash, its end and the node that signed it"></td>
<td width="50%"><img src="docs/readme/bill-refused-1440.jpg" alt="One letter changed: refused by the contract"></td>
</tr>
</table>

**2. A tab for things that cost a cent.** One payment through the jar takes ten seconds and three transactions. So put a dollar on a [tab](contracts/tab) and sign for each thing you buy. A signature counts only together with the shop's own receipt, so still nobody has to trust anybody. We bought [a hundred things](#live-runs) over Lightning, 0.6 seconds each. On Stellar that is two transactions and 27 bytes for each purchase.

<p align="center"><img src="docs/readme/tab-1440.jpg" alt="A slate that keeps count of small purchases, beside the lines that were bought" width="92%"></p>

**3. Keys that can only pay bills.** Give an AI agent an [allowance](contracts/allowance) for each day, or the key of a tab. It can pay every web service that takes Lightning, over [L402](https://docs.lightning.engineering/the-lightning-network/l402) or the [Machine Payments Protocol](https://paymentauth.org/draft-lightning-charge-00.html), and those services never have to hear of Stellar. The contract keeps the limit, not our code.

**4. Two keys, one touch.** A fingerprint account can add a second, [quantum-safe key](contracts/quantum) that the passkey makes by itself. From then on the account wants both signatures. The second one is 5,261 bytes long, too much for a payment of a cent. A tab needs it once. [What it protects, and what not](https://leyden-pay.vercel.app/app/keys).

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

## Nobody here has a special key

No contract has an owner, a fee, a pause or an upgrade. Dollars leave the jar in two ways only: to whoever shows the shop's secret, or back to the payer.

| If | Then |
|---|---|
| The provider never promises | After two minutes anyone can send the dollars back, and only to you |
| It promises and then stops | After 48 hours they come back with a tenth on top, out of its bond |
| The Lightning payment fails | The provider gives them back at once |
| One oracle lies or stops | The [price guard](contracts/price) takes the middle one of three, and only if a second one agrees |
| The provider of your tab disappears | You say so to the contract, and one hour later everything comes back |

**Eight thefts, sent for real.** A wallet never sends a call that cannot work, so [a script](apps/provider/scripts/attacks-testnet.ts) has sent them on purpose. The ledger keeps them as failed transactions.

| Theft | The contract's reason | On the ledger |
|---|---|---|
| One letter of the shop's bill is another | `WrongChecksum` | [eae695b1…](https://stellar.expert/explorer/testnet/tx/eae695b19e74c8bf28a9a0398bf8e54c0ef7085d635061e03279f1ae381d3269) |
| A tenth more than the market price | `TooExpensive` | [a5af3283…](https://stellar.expert/explorer/testnet/tx/a5af32832b50b7b5410d9a5b4dd89a5612e58ebfa71eea33572e80b15193ce42) |
| A guess in place of the shop's secret | `WrongSecret` | [ae901825…](https://stellar.expert/explorer/testnet/tx/ae9018257118aabc806b7c683b564a3747f94342d8caafd4351beeb6922e25b5) |
| The secret of a finished payment, once more | `Closed` | [0b6891d4…](https://stellar.expert/explorer/testnet/tx/0b6891d416d6ac719de0fc9e834b45b295ae08c5de441dd7ff9c94eb847e7321) |
| The dollars of a finished payment, back to the payer | `Closed` | [7afd8730…](https://stellar.expert/explorer/testnet/tx/7afd8730c0ca61862d412f653825b6819a4f96f1287dffc3ae452b802cbc2a1f) |
| A provider writes a larger amount on the payer's voucher | the signature is wrong | [b469194d…](https://stellar.expert/explorer/testnet/tx/b469194d8cac272ea7d02d1f701fed7a16553421deae9742b2ab5fd0c4051f99) |
| A provider that has not paid the shop guesses its secret | `WrongSecret` | [8c329ade…](https://stellar.expert/explorer/testnet/tx/8c329ade2c8d5170749a16f4b64849b529c26cb0b5c840a1b9aa7d6536a232c6) |
| The payer takes the dollars back while the provider still has time | `TooEarly` | [d1c1965e…](https://stellar.expert/explorer/testnet/tx/d1c1965eb1e7b1ac590333958bcbc72c1151fb0e2e76d6a8902cb87bf38722f8) |

What we ourselves got wrong, and the test that guards each fault now: [**docs/FOUND.md**](docs/FOUND.md). What is still open: [known limits](SECURITY.md#known-limits).

## Live runs

| What happened | Seconds | Transactions |
|---|---|---|
| Paid **somebody else's Lightning address** $0.81, through a provider without a node | 10 | [pay](https://stellar.expert/explorer/testnet/tx/663c21e5d1d1a4bc53e90eb404de77fdbcc756f43fb60d175c31ebd664ed9e31), [accept](https://stellar.expert/explorer/testnet/tx/0921f9bf231462592e95152b38234128015ef4265765b54edf0e1584aeb53318), [claim](https://stellar.expert/explorer/testnet/tx/7845d5f437eed44a0f20e259e18e720f89681808acc8c20398fc935dafe70b28), [its own service says paid](https://lnurl.mutinynet.com/verify/7e6e21897a2e5b5c8ac8748795f3bd2cb942118cfbc07342e1185f5922bb9d95/bcb4f801919a632388d450ee0f1ba056f0fbf02dda3b00670d8c31d162259b29) |
| Paid **a shop** with a public Lightning wallet $1.51 | 10 | [pay](https://stellar.expert/explorer/testnet/tx/ecb658f6e70221274817dfb017e0f3ac35629dfa43f001fdcd4acf9d7c8cb1f3), [accept](https://stellar.expert/explorer/testnet/tx/011b1fabdc918f2447f2ad1788612f8496e5e458ea977ecdb56f956316b7cdf7), [claim](https://stellar.expert/explorer/testnet/tx/4794db0144106f816d60116e0076359b95ae8b523b9795fa4019e426e1868664) |
| **100 Lightning payments** from one tab, $0.59 together | 0.6 each, 2.1 at most | [open](https://stellar.expert/explorer/testnet/tx/2c6a17fe5b30b15761b05b2fd39b32650861b08c9086a950ee82438d926d9044), [close](https://stellar.expert/explorer/testnet/tx/8ea920da483bedd488559aa00ea71a7cd75c34eb56fee1d567499a1c68225df4), [all receipts](docs/evidence.json) |
| **Received** a Lightning payment as $1.00 on Stellar | 5 | [hold](https://stellar.expert/explorer/testnet/tx/4098fe76851d9fb07fdd8a0f3b8fa41e9fee0d4b9d6e490be8235b5834bb9b2e), [claim](https://stellar.expert/explorer/testnet/tx/8d43059769b8f072687d35d3bfdf98225e0252ea633f9767eba0fde39642c9a2), [the payer's wallet agrees](https://cashu.mutinynet.com/v1/melt/quote/bolt11/01a2b12e-8149-75d1-a96c-d45d8bbd3093) |
| **A key with $1.50 a day** paid $1 from an account that it does not own | 10 | [pay](https://stellar.expert/explorer/testnet/tx/e80c51c8e12d9d4064b8bacb74bc639ed774cd8b2f9626168bdc45161b65c943), [accept](https://stellar.expert/explorer/testnet/tx/aa38416efaf302f2e2ce566e4bcc7c004a8115785eb75df289509a05c916ece7), [claim](https://stellar.expert/explorer/testnet/tx/94249110fa36f65dcfa9f4cd3f440703bd622bde8a03df36246aced5295569f6) |
| **Two signatures**, the second quantum-safe, opened a tab with one touch |  | [open](https://stellar.expert/explorer/testnet/tx/50ce1f7eddce3cf70e6a56bed07ffe0d58b35cf2d2fcab913319081bacf9c6f6) |
| **A silent provider**: nobody promised, and the dollars came home | 130 | [pay](https://stellar.expert/explorer/testnet/tx/a0bf4e054f878f3cbfb8a1cc35caf323ed005531d46cd9933a496a62dd2ebe0c), [refund](https://stellar.expert/explorer/testnet/tx/17071a80a43db42047fe9ff595feda068f59691d3934e6c745bb5ff44ef65bb5) |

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

## Who it is for

Square has switched on bitcoin payments for [more than a million sellers in the US](https://finance.yahoo.com/news/square-reaches-1-million-bitcoin-173000780.html), paid over Lightning, and BTC Map counted [26,914 merchants worldwide](https://blog.btcmap.org/posts/2026-08/) in August 2026. [One public index](https://402index.io) lists 1,398 web services that machines can pay over Lightning. Somebody whose money is dollars on Stellar can pay none of them today without selling first. These are the tills Leyden is built for.

| Who | What they get |
|---|---|
| Somebody who saves in USDC | Scan, approve once, and the shop has its bitcoin |
| A shop or freelancer paid from abroad | Any Lightning wallet pays, and the day ends in USDC |
| Whoever runs an AI agent | A key that pays for things and cannot empty the account |
| A Stellar wallet | [A library](packages/pay) that adds all of this and checks everything itself |
| Whoever runs a provider | 1% of every payment, without holding a customer's money. [A little ecash is enough](docs/PROVIDER.md#the-short-way-ecash), no node needed |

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

- **351 tests**, among them every example of the Lightning specification, 2,000 random bills against another implementation and 36,000 random calls to the jar, checked after every single one.
- **The tests are tested.** [A tool](contracts/mutants.py) breaks the contracts in small ways, one at a time, and counts what the tests notice: 238 of 251. The other 13 change nothing or cannot be reached.
- **It works today, not only on the day of the demo.** Every six hours [new accounts](https://github.com/mohamedwael201193/leyden/actions/workflows/live.yml) pay, sell, buy from a tab and try to cheat on the live site.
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
