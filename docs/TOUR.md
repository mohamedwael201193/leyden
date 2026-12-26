# A tour of Leyden

Every picture was taken on [the live site](https://leyden-pay.vercel.app) on 26 and 27 December 2026, at 1440 and 390 px, with new accounts and real test payments.

## 1 · Start with a finger, one press or your own wallet

<table>
<tr>
<td width="72%"><img src="readme/landing-1440.jpg" alt="The landing page with the jar and the card machine"></td>
<td width="28%" valign="top"><img src="readme/ways-in-390.jpg" alt="Three ways to open a wallet on a phone"><br><sub>390 px</sub></td>
</tr>
</table>

| Way in | What you get | What it asks of you |
|---|---|---|
| **Fingerprint or face** | An account of your own on Stellar, with test dollars, in about fifteen seconds | One touch. No seed phrase, no extension, no email |
| **Just try it** | A test wallet in this browser | One press |
| **Your Stellar wallet** | Varial (formerly Freighter), MetaMask, LOBSTR, xBull and more, through Stellar Wallets Kit | An approval for each signature |

<img src="readme/welcome-1440.jpg" alt="An open jar on a white counter, dollars hanging in the air above it, two locks on its neck, and three ways in below" width="100%">

The dollars hang in the air until the account is really open, and the first lock closes when the ledger says so. The gold one is [the second key](#7--two-keys-one-touch), for whoever wants it.

The fingerprint account is OpenZeppelin's smart account, through Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit). Paying takes one touch and receiving takes none. We use no fee service on purpose: it would see the secret of an incoming payment before the ledger does.

## 2 · See the price before anything moves, then watch it move

<table>
<tr>
<td width="50%"><img src="readme/price-1440.jpg" alt="The price step, and beside it the bill as the contract has read it"></td>
<td width="50%"><img src="readme/moving-1440.jpg" alt="Dollars going into the jar, with the four steps of the payment"></td>
</tr>
</table>

The contract reads the bill before anything moves, and your browser says whether it reads the same. The price is compared twice: by the browser with two exchanges, and by the contract with three oracles. Each step on the left is a transaction or a secret that you can open.

## 3 · Do not take our word for it

<table>
<tr>
<td width="55%"><img src="readme/paid-1440.jpg" alt="Shop paid, with the printed receipt and the answer of the shop's wallet"></td>
<td width="45%" valign="top"><img src="readme/payment-1440.jpg" alt="One payment with its three transactions, its secret and its hash"></td>
</tr>
</table>

**Ask the shop** makes your browser ask the shop's own wallet service, which we do not run, whether the money arrived. Every payment keeps a page with its transactions, its secret and its hash.

## 4 · Buy by the cent

<table>
<tr>
<td width="60%"><img src="readme/tab-1440.jpg" alt="A slate that keeps count of what was bought, beside the lines that were bought"></td>
<td width="40%" valign="top"><img src="readme/tab-settled-1440.jpg" alt="The tab is settled: many purchases, two transactions, and a printed receipt"></td>
</tr>
</table>

Put any amount from $0.50 to $25 on a tab. The demo shop sells Benjamin Franklin's advice about money, one line for a cent, and every line is a Lightning payment of its own. While a tab is open, ordinary codes are paid from it, too, and so is whatever another Lightning app wants to pay: press **Pay from another Lightning app** and give it the link. When you close the tab, one transaction pays the provider and sends the rest back to you.

<img src="readme/connect-1440.jpg" alt="A tab with a link for another Lightning app, as a code to scan, and what that app has bought" width="100%">

Here the library of Alby has bought three things. It has never heard of Stellar. The link in this picture was taken back before anybody saw it.

## 5 · Run a till that ends in dollars

<table>
<tr>
<td width="29%" valign="top"><img src="readme/till-390.jpg" alt="The till on a phone with a QR code for two dollars"></td>
<td width="29%" valign="top"><img src="readme/sold-390.jpg" alt="The till says paid"></td>
<td width="42%" valign="top"><br><b>Type a price and show the code.</b><br><br>Any Lightning wallet on the test network can pay it, and the dollars land in your Stellar wallet a few seconds later.<br><br>No second phone? Press <b>Let our demo customer pay it</b>. It spends what the demo shop earned from other visitors.<br><br>The day's sales stay on the page, each with its transaction, and leave as a CSV.<br><br><a href="https://leyden-pay.vercel.app/app/shop">Open the till</a></td>
</tr>
</table>

## 6 · Give somebody an allowance

<table>
<tr>
<td width="74%"><img src="readme/allowance-1440.jpg" alt="An allowance for a shopping agent, with the settings for an AI agent and a jar that shows what is left"></td>
<td width="26%" valign="top"><img src="readme/allowance-paid-390.jpg" alt="Somebody else's phone has paid with the allowance"></td>
</tr>
</table>

One touch gives a key with a daily limit. Hand it over as a QR code, or paste the settings into an AI agent. The key pays Lightning bills and nothing else. If you like, it pays only one Lightning node: paste a bill of the shop, and the contract reads the node out of it. [Give one](https://leyden-pay.vercel.app/app/allowance), and take it away again.

## 7 · Two keys, one touch

<img src="readme/vault-1440.jpg" alt="A box with two locks. Somebody has a copy of the first key: that lock turns, and the door stays shut" width="100%">

On the first page you can break the first key yourself. In the app you add the second one.

<img src="readme/keys-1440.jpg" alt="A safe-deposit box with two keys, and a list of what the second key protects and what it does not" width="100%">

The passkey makes a second, quantum-safe key out of itself, so there is nothing new to keep. From then on the account wants both signatures, and one touch gives both. [The page](https://leyden-pay.vercel.app/app/keys) also says what this does not protect.

## 8 · See everybody who can pay

<img src="readme/provider-1440.jpg" alt="The provider's live page: ready to pay, payments finished, seconds from lock to paid shop, and the list of all providers with their bonds" width="100%">

The [provider's page](https://leyden-pay.vercel.app/app/provider) shows what ours can still pay, how long payments take, and the list that the contract keeps. The numbers include our own tests, and it says so. When you pay, ours is asked first. The others name their price when you ask for it, or when ours cannot pay.

## 9 · Take it back, and try to cheat

<table>
<tr>
<td width="50%"><img src="readme/silent-1440.jpg" alt="Nobody answers: the provider has two minutes to promise"></td>
<td width="50%"><img src="readme/home-1440.jpg" alt="Your dollars are home"></td>
</tr>
</table>

[The refund](https://leyden-pay.vercel.app/app?try=refund) is a rehearsal: this provider is asked to stay silent. After two minutes the dollars go home by themselves, also after a reload, and even when the browser is closed. Nobody has to agree.

<img src="readme/refused-1440.jpg" alt="Attempts to cheat, each refused by the contract" width="100%">

On [the proof page](https://leyden-pay.vercel.app/app/proof) the thefts are only simulated against the live contract, so trying them costs nothing. The ones that were sent to the ledger are linked beside them.
