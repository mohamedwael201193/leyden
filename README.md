<!-- film:start -->
<p align="center">
  <a href="https://youtu.be/Vxl6zAC0Ol4"><img src="docs/film/cover.jpg" alt="Watch the film of Leyden, 2 minutes 42 seconds" width="100%"></a>
</p>
<!-- film:end -->

<p align="center"><b><a href="https://youtu.be/Vxl6zAC0Ol4">Watch the film on YouTube, 2:42</a></b></p>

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
> Leyden runs on test networks: Stellar testnet with Circle's test USDC, and Mutinynet, a public Bitcoin test network with wallets, shops and nodes that are not ours. Any Lightning address there can be paid. Nobody has audited it. Nothing here costs real money.

## Try it in three minutes

No wallet, no account, no key. Every step sends real transactions on public test networks.

| Do this | Takes | What you should see |
|---|---|---|
| [Press **An espresso**](https://leyden-pay.vercel.app/app?start=guest), then **Put $1.51 in the jar** | 35 s | The contract reads the bill in colour, the shop is paid in ten to fifteen seconds. **Ask the shop** asks its own wallet, which is not ours |
| [Change one letter](https://leyden-pay.vercel.app/#read) of the bill | 5 s | The live contract refuses it |
| [Open a tab](https://leyden-pay.vercel.app/app/tab) and press **Buy the lines** | 40 s | A line of Franklin for every cent, about one a second. Then close it: two transactions for all of them |
| [Check it all now](https://leyden-pay.vercel.app/app/proof) | 30 s | Your own browser makes 94 checks on public networks, and never asks our provider. If one cannot be made, it says which. Two wallet services do not answer browsers, so our site passes their answers on, and of the contract files GitHub tells a browser only the hash. `pnpm verify` asks and reads them all directly |
| `node scripts/judge.mjs` in a fresh clone | 10 min | 398 tests, new payments made on the spot, one table. [What it does](docs/CHECK.md) |

## How to run it

You need [Node 24](https://nodejs.org) and nothing else: no key, no wallet, no `.env`, no submodule.

```bash
git clone https://github.com/mohamedwael201193/leyden
cd leyden
node scripts/judge.mjs
```

That one command installs from the lockfile, runs every test, checks the public evidence, makes new test payments and prints one table. It takes about ten minutes. Something that is missing is named and skipped, never counted as passed. The contracts' tests want [rustup](https://rustup.rs), which fetches the pinned compiler by itself.

| You want | Command |
|---|---|
| Only the site, on http://localhost:5190 | `npx pnpm@10 install && npx pnpm@10 dev` |
| Everything in a clean box, with only Docker | `docker build -f sandbox/Dockerfile -t leyden . && docker run --rm leyden` |
| One real test payment, 30 seconds | `npx pnpm@10 install && npx pnpm@10 demo` |

After every push and every day, GitHub [makes a fresh clone](https://github.com/mohamedwael201193/leyden/actions/workflows/clone.yml) on Linux, macOS, Windows and in Docker, and does exactly this. What each line means: [docs/CHECK.md](docs/CHECK.md).

## Who it is for

Shops take bitcoin over Lightning, and dollars on Stellar cannot pay them. BTC Map counted [26,914 merchants worldwide](https://blog.btcmap.org/posts/2026-08/) in August 2026 who chose to. Square has switched it on for [more than a million sellers in the US](https://finance.yahoo.com/news/square-reaches-1-million-bitcoin-173000780.html), who get dollars unless they ask for bitcoin. How many of those are paid with it, nobody has published. Machines are next: [one public index](https://402index.io) lists 1,398 paid addresses at 170 hosts. We asked them all, 36 hosts answered with a Lightning invoice, and the contract read every one.

When we began, we knew of no wallet that pays any of these from USDC on Stellar in one step. Without one, you sell on an exchange, send bitcoin to a second wallet and pay from there.

| Who | What they get |
|---|---|
| **An AI agent that holds USDC** | A tab: it buys from any web service that takes Lightning, by the cent, and can lose no more than what is on the tab |
| **A Stellar wallet** | A "pay Lightning" button. [The library](packages/pay) checks everything itself |
| Somebody who saves in USDC | Scan, approve once, and the shop has its bitcoin |
| A shop or freelancer paid from abroad | Their customer pays with a Lightning wallet, and the day ends in USDC |
| Whoever has some bitcoin to lend | 1% of every payment, for lending it for some seconds and carrying two risks. [What that earns and what it costs](docs/PROVIDER.md#is-it-worth-it). [A little ecash is enough](docs/PROVIDER.md#the-short-way-ecash) to begin |

Today this runs on test networks, so it cannot pay those tills yet. Nobody but us runs a provider yet either.

## What is new here

Locking money under the hash of a Lightning payment is an old idea, and a well-tried one. We did not invent it. This is what we added:

**1. The contract reads the bill.** A Lightning invoice is a bill that the shop's own node has signed. Most contracts are *told* what it says: a hash, an amount, a deadline. This one takes the bill itself. It recovers the shop's key from the signature, reads the amount and the time, and refuses a bill with one letter changed. It has read 36 real mainnet invoices from 29 Lightning nodes, all of them right. When we wrote it, we searched for another contract that does this, also on other chains, and found none. By now we have seen one more on Stellar.

<table>
<tr>
<td width="50%"><img src="docs/readme/bill-1440.jpg" alt="A Lightning invoice in colours: the live contract has read its amount, its hash, its end and the node that signed it"></td>
<td width="50%"><img src="docs/readme/bill-refused-1440.jpg" alt="One letter changed: refused by the contract"></td>
</tr>
</table>

**2. A tab for things that cost a cent.** We have not seen this for Lightning anywhere else. One payment through the jar takes ten to twenty seconds and three transactions. So put a dollar, or any amount up to $25, on a [tab](contracts/tab) and sign for each thing you buy. A signature counts only together with the shop's own receipt: without it, the provider holds paper that is worth nothing. We bought [a hundred things](#live-runs) over Lightning, 0.6 seconds each. On Stellar that is two transactions and 27 bytes for each purchase. The fee is 1%, and at least 2 sats for each purchase: a tenth of a line that costs 20 sats, and 1% from 200 sats on.

<p align="center"><img src="docs/readme/tab-1440.jpg" alt="A slate that keeps count of small purchases, beside the lines that were bought" width="92%"></p>

**3. The Lightning app that you have can stay.** We have not seen this from a stablecoin wallet on Stellar either. Many of them ask a wallet to pay through [Nostr Wallet Connect](https://nwc.dev). An open tab answers to that. Give the app a link, and it pays any Lightning invoice from your dollars on Stellar, without having heard of either. Your browser is the wallet, so the key never leaves it, and the contract keeps the limit. [A browser test](apps/web/e2e/stranger.e2e.ts) does it with the library of Alby, which is not ours: about two seconds for a payment, and more than what is on the tab is refused.

<p align="center"><img src="docs/readme/connect-1440.jpg" alt="A tab with a link for another Lightning app, as a code to scan, and what that app has bought" width="92%"></p>

## How a payment works

<p align="center"><img src="docs/submission/how.svg" alt="One payment in four steps: dollars go into the jar, the contract reads the bill, a provider pays the shop, and the shop's receipt opens the jar" width="100%"></p>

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
| It promises and then stops | After 5 hours they come back with a tenth on top, out of its bond |
| The Lightning payment fails | The provider gives them back at once |
| One oracle lies or stops | The [price guard](contracts/price) takes the middle one of three, and only if a second one agrees. Two that have both stopped do not beat the one that is awake |
| The provider of your tab disappears | You say so to the contract, and one hour later everything comes back |

<p align="center"><img src="docs/submission/refused.svg" alt="Eight thefts, each refused by the contract" width="92%"></p>

**Eight thefts, sent to the ledger.** A wallet never sends a call that cannot work, so [a script](apps/provider/scripts/attacks-testnet.ts) has sent them on purpose. The ledger keeps them as failed transactions.

| Theft | The contract's reason | On the ledger |
|---|---|---|
| One letter of the shop's bill is another | `WrongChecksum` | [533fd69f…](https://stellar.expert/explorer/testnet/tx/533fd69f54df2adce95a480d8f7e563f106b5fd5d34c40a22917ed824f57ce35) |
| A tenth more than the market price | `TooExpensive` | [4d431499…](https://stellar.expert/explorer/testnet/tx/4d431499e6944d0bb3afcc73061f24e9aa74e6c2edb850ff93ffd6c4ac32eadd) |
| A guess in place of the shop's secret | `WrongSecret` | [85a67211…](https://stellar.expert/explorer/testnet/tx/85a67211ece37c321c38d3a441ebe25289a872a65956d305a1c26cd5816aa15f) |
| The secret of a finished payment, once more | `Closed` | [f3070090…](https://stellar.expert/explorer/testnet/tx/f307009032eb2f45b547a966a0a904488bcc407ac573178e449ce9f792cab067) |
| The dollars of a finished payment, back to the payer | `Closed` | [1af1580f…](https://stellar.expert/explorer/testnet/tx/1af1580fdf348478bc5b613412321bde714ed80bd8021ad61f67e60cfbbdaa7b) |
| A provider writes a larger amount on the payer's voucher | the signature is wrong | [9d446d40…](https://stellar.expert/explorer/testnet/tx/9d446d401e70c371dd5660d6dfdcc4cd294c8a801d51c2027ee3a84497242ad0) |
| A provider that has not paid the shop guesses its secret | `WrongSecret` | [062a9204…](https://stellar.expert/explorer/testnet/tx/062a9204eddcadda880eebe5288f48d3dea9276fbb000cbf8806375e00a57c3a) |
| The payer takes the dollars back while the provider still has time | `TooEarly` | [164bec2b…](https://stellar.expert/explorer/testnet/tx/164bec2b20a8b36fec15e5ce20a617a9f6b26e4051d91ba15f5c119315664abc) |

What we ourselves got wrong, and the test that guards each fault now: [**docs/FOUND.md**](docs/FOUND.md). What is still open: [known limits](SECURITY.md#known-limits).

## Two more locks

- **An allowance for each day.** An AI agent or a child gets [a key](contracts/allowance) that can only pay Lightning bills, up to your limit. The contract keeps the limit, not our code. If the key is stolen, the thief can spend that limit again each day, until you take the key away.
- **A second, quantum-safe key.** A fingerprint account can want [two signatures](contracts/quantum), both made by the same touch. The second one is 5,261 bytes long. That is too much for one payment of a cent. A tab needs it only once, and then buys a hundred things. [Break the first key](https://leyden-pay.vercel.app/#keys) and see what the door does, or read [what the second one protects, and what not](https://leyden-pay.vercel.app/app/keys).

## Live runs

Our own scripts made these with new accounts on 26 December, except where it says visitors. The seconds are the ledger's, from the first transaction to the last. For the tab they are the buyer's, for one purchase.

| What happened | Seconds | Transactions |
|---|---|---|
| Paid **somebody else's Lightning address** $0.81, through a provider without a node | 10 | [pay](https://stellar.expert/explorer/testnet/tx/9ba73d3dd3aa31e980d885c47f2f7eaab041f0550d1595778129a15050bed30d), [accept](https://stellar.expert/explorer/testnet/tx/f7ceeefff951d56ddbb98ed0d8096b326b46136acc13b50ba1734dd00fe821d4), [claim](https://stellar.expert/explorer/testnet/tx/d18b2ab7cf55ba4b8468afff9ba533a784cbe330b35b054e5141d2c78986b30a), [its own service says paid](https://lnurl.mutinynet.com/verify/7e6e21897a2e5b5c8ac8748795f3bd2cb942118cfbc07342e1185f5922bb9d95/c55462d84ce58c52a1beef1d5d84b8de5a823db7bc68d118e2513a30d1c33a20) |
| Paid **a shop** with a public Lightning wallet $0.50 | 15 | [pay](https://stellar.expert/explorer/testnet/tx/d1866b96423a0617413e2328b8f14b5fd01b2f63c1652b86bab70a03deaa2e3a), [accept](https://stellar.expert/explorer/testnet/tx/ac163f2f4e05a2ddbb634d2f6cab079fc4d9e439c2484dd1e64c0863cc97121b), [claim](https://stellar.expert/explorer/testnet/tx/48ec4406d5f9f0f06c1a872cbb20aacabab80c54bbe07d02785b13b3de949047), [the shop's wallet says paid](https://cashu.mutinynet.com/v1/mint/quote/bolt11/01a2b438-0d6c-7d1b-9549-b869d7d5adff) |
| **Three visitors**, asked in a group chat on 31 December, each bought an espresso for $1.51. That they are three people is our word, the payments are on the ledger | 10 | [first](https://stellar.expert/explorer/testnet/tx/cbc7b29280f68c3dc43a1aebfcb25e7628d649afb0f9d5372203d8e1bf470d56), [second](https://stellar.expert/explorer/testnet/tx/a6049504ee4dafa288bd842c27fb37db9d824cd5b4a7c76f2cb5a01bbb99e415), [third](https://stellar.expert/explorer/testnet/tx/33411715c1352f136d428d23bc7e148cf23038689b34857b0b08624b19916238) |
| **100 Lightning payments** from one tab, $0.59 together | 0.6 each, 1.9 at most | [open](https://stellar.expert/explorer/testnet/tx/e5b67c6695b978eeea777e818998fb1f4b7a67896bbd3cd6a0c98aa8e35fc758), [close](https://stellar.expert/explorer/testnet/tx/64f88a6f32b6ec1a24a948f7986111154a41bbaea631e7ab00d998f33a25dcc7), [all receipts](docs/evidence.json) |
| **Received** a Lightning payment as $1.00 on Stellar | 5 | [hold](https://stellar.expert/explorer/testnet/tx/58b4c3992bbbdd159672d1ea329c22d077557b3d035f7b9bdb6667b02bf7c474), [claim](https://stellar.expert/explorer/testnet/tx/0ebd5e15422a20b62077157172aa545a92adde4d06a369fcb0a8cc9089570955), [the payer's wallet agrees](https://cashu.mutinynet.com/v1/melt/quote/bolt11/01a2b438-14da-7f3e-8368-512080e99e4b) |
| **A key with $1.50 a day** paid $1.01 from an account that it does not own | 10 | [pay](https://stellar.expert/explorer/testnet/tx/3593c5965e303b8bbaf018cec2895632293c4360cc7958d707574d3932297221), [accept](https://stellar.expert/explorer/testnet/tx/af4cfd590fe2c36ab9b5712115af6cfebb81712756687dfbd1c31bd4a6392d03), [claim](https://stellar.expert/explorer/testnet/tx/efd6b245c2fd5ea407fbc0cb8fcc0e50136bbfc82da890d2aed15cc2df502acc) |
| **Two signatures**, the second quantum-safe, opened a tab with one touch |  | [open](https://stellar.expert/explorer/testnet/tx/5ee6efc769f7dfa6b4ee30dd05d4dba8257a5037d38eb2fb2d1e49ed778782c3) |
| **Nobody promised to pay, and the payer never came back.** The dollars went home anyway | 160 | [pay](https://stellar.expert/explorer/testnet/tx/2af2ad5e565f84d6e468c3d436efe984876cd32c2ceb813b2b17a9ef9be3e84d), [refund](https://stellar.expert/explorer/testnet/tx/ca8f03cf9d85fcfc627bbff8eacff8cbe19f8186a5c698a02e100cca8152c70d) |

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
| The prices, from two exchanges and three oracles | Most payments so far are our own tests. Three are from [visitors that we asked](#live-runs) |

**Not done yet.** No payment on the main network: [the script](apps/provider/scripts/mainnet.ts) is written and was rehearsed on testnet. No audit. The library is not on npm. There is no recovery contact for a lost passkey. BOLT 12 offers do not work, because they show their hash too late for a jar that is filled first.

## The road to the main network

<p align="center"><img src="docs/submission/road.svg" alt="The road: live on testnet now, then an audit, the main network with small limits, an open market of providers, and a library on npm" width="100%"></p>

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

- **398 tests**, among them every example of the Lightning specification, 2,000 random bills against another implementation and 36,000 random calls to the jar, checked after every single one.
- **The tests are tested.** [A tool](contracts/mutants.py) breaks the contracts in small ways, one at a time, and counts what the tests notice: 244 of 257. The other 13 change nothing or cannot be reached.
- **The live site is tested too.** Every twelve hours [new accounts](https://github.com/mohamedwael201193/leyden/actions/workflows/live.yml) pay, sell, buy from a tab and try to cheat on the live site. The red runs of 25 and 26 December are real: in six of them this repository was still private, so GitHub did not hand out the contract files that the check compares, and [the others are explained](docs/FOUND.md#on-the-live-site). On 31 December two runs found a real fault: our provider had run out of test bitcoin, and payments failed until that evening. It now refills itself while our demo customer still has some.
- **The code on Stellar is this code.** GitHub [builds the contracts in public](https://github.com/mohamedwael201193/leyden/releases), and `pnpm verify` compares them byte for byte.

## Where to look

| You want to know | Look at |
|---|---|
| Does it run? | [Pay for a coffee](https://leyden-pay.vercel.app/app?start=guest), [live runs](#live-runs), [one command](docs/CHECK.md) |
| What is new? | [What is new here](#what-is-new-here) |
| Who needs it? | [Who it is for](#who-it-is-for) |
| Can I build on it? | [How it is tested](#how-it-is-tested), [what we got wrong](docs/FOUND.md), [SECURITY.md](SECURITY.md) |

MIT. Photographs by Shixart1985 (CC BY 2.0) and Takeaway (CC BY-SA 3.0), from Wikimedia Commons. The words of Benjamin Franklin are from Project Gutenberg. The USDC, Stellar and Bitcoin marks belong to their owners.

<p align="center"><sub>Leyden · named after the Leyden jar of 1745, the first thing that could hold a charge</sub></p>
