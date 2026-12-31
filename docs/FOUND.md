# What we got wrong, and what stops it now

Before each release, AI reviewers that had no part in writing the code tried to break it. They found real faults. This is the list, the serious ones first, with the test that would notice each of them today. **It is not an audit.** Nobody has audited Leyden.

## In the contracts

| What was wrong | What it could have cost | What we changed | The test |
|---|---|---|---|
| A payer closes the USDC line of their own account. Now the provider cannot send the dollars back, so its promise "breaks" | A tenth of the payment, out of an honest provider's bond, again and again | `release` ends a promise without touching the payer's account. The dollars wait in the jar | `a_payer_who_takes_no_dollars_cannot_hold_a_provider_to_its_promise` in [jar](../contracts/jar/src/test.rs) |
| A provider promises, does nothing for two days and gives the dollars back in the last second | The payer waits for 48 hours and gets nothing for it | From the deadline on, giving back costs the same tenth as a broken promise | `a_promise_that_is_over_costs_a_tenth_whoever_ends_it` in [jar](../contracts/jar/src/test.rs) |
| One dollar, moved in and out, fills the public list of providers without end | Honest providers drown in empty entries | One dollar of every bond stays until the provider leaves, and no promise can tie it | `the_last_dollar_cannot_be_broken_out_of_the_list` in [jar](../contracts/jar/src/test.rs) |
| A stranger signs a copy of the shop's bill with the same hash and pays that one first | The receipt of the real bill was hidden, and the next payer could pay for nothing | A receipt is kept for the hash together with the node that signed | `a_forged_bill_with_the_same_hash_touches_nothing` in [jar](../contracts/jar/src/test.rs) |
| The key of an allowance throws the owner's dollars into the jar without a bill | The limit of a day, lost for ever and to nobody's gain | The allowance lets a transfer through only under the very signature that also pays a bill | `the_dollars_of_a_bill_move_only_under_the_same_signature` in [allowance](../contracts/allowance/src/test.rs) |
| **Tab, found before it was released.** The payer is the shop, too. It holds the Lightning payment back, says "hurry", takes the dollars after an hour, and then takes the bitcoin | The whole last purchase, out of the provider's pocket | `close` keeps the last purchase in the contract for two days while its secret is not known | `a_shop_that_holds_the_payment_back_gains_nothing` in [tab](../contracts/tab/src/test.rs) |
| The tab said in its event that the rest went back, also when the payer's account did not take it | No money. A program that reads the events would have counted wrong | Version 1.0.1 says what went back and what still waits | `an_account_that_takes_no_dollars_cannot_stop_the_provider` in [tab](../contracts/tab/src/test.rs) |
| Two price oracles that write only when the price moves have both stopped. They agree with each other, so the guard believed them and not the one that was awake | A price limit that is up to a day old | Guard 1.1.0: when a quick oracle is awake and says something else, there is no price, and the app says so | `two_feeds_that_have_stopped_do_not_beat_the_one_that_is_awake` in [price](../contracts/price/src/test.rs) |
| An oracle that writes its time in the wrong unit is years ahead, and its answer never gets old | The same | A time more than five minutes ahead is no answer | `an_answer_from_the_future_is_no_answer` in [price](../contracts/price/src/test.rs) |

## In the programs around them

| What was wrong | What it could have cost | What we changed | The test |
|---|---|---|---|
| The library signed what a public server proposed, as long as it had the right shape | A hostile server could have chosen another receiver, or another owner for a fingerprint account | It signs only what is, byte for byte, the call that it has built itself | `a server that proposes the right call with other arguments gets no signature` in [pay](../packages/pay/test/ledger.test.ts) |
| One slow answer of the mint, or a new version that starts at the wrong moment | The whole purse of a provider without a node | Coins are written down before they are traded, and two copies never touch the same ones | `a new copy that starts in the middle of a trade leaves the coins of the old one alone` in [provider](../apps/provider/test/light.test.ts) |
| Two copies of a provider pay the same bill in the same moment | The coins of that payment, a second time | The database lets one of them begin | `two copies at the same invoice at the same moment pay it once and lose no coins` in [provider](../apps/provider/test/light.test.ts) |
| One payment that had gone home already stopped the search for all later ones | Every new payment waits, for up to eight days | A lock that is gone is skipped after twenty seconds | `locks that were gone before we looked do not stop the search` in [provider](../apps/provider/test/engine.test.ts) |
| An AI agent waited for ever for a provider that was gone | The dollars stayed in the jar until a person noticed | The agent's wallet watches the ledger itself and takes the dollars back by itself | `a provider that never promises: the dollars go back by themselves` in [agent](../packages/agent/test/wallet.test.ts) |
| Twelve large bonds pushed every other provider out of the comparison | No honest price for the payer | Four of the twelve places are given by chance | `twelve large bonds cannot hide everybody else` in [pay](../packages/pay/test/market.test.ts) |
| Web addresses and texts of strangers reached the network around the agent, and the agent itself | A stranger's words read as an instruction | Only public web addresses, and every stranger's word is cut short and marked as one | `no address leads into the network around the program` in [agent](../packages/agent/test/wallet.test.ts) |
| The library took a signature that the ledger could refuse | A provider could have paid for a voucher that it cannot cash | The library is as strict as the ledger | `a signature is good for its own words and for nothing else` in [pay](../packages/pay/test/tab.test.ts) |
| A gateway in front of the provider answered "502" after the shop was paid. The library took that for "nothing was paid" | Every later purchase from that tab was refused, and an AI agent could have bought the same thing twice | Only the provider's own "no" counts as one. After anything else the library asks what really happened | `a gateway that fails after the shop was paid neither blocks the tab nor says that nothing was paid` in [provider](../apps/provider/test/tabs.test.ts) |
| Whoever reloaded the page while dollars were in the jar saw an empty page, and nobody sent the dollars home | They waited in the contract until the visitor found a button | The payment goes on after a reload, and a bar on every page shows dollars in the jar. They go home by themselves, also when the browser is closed: the provider sends back what nobody has promised to pay | `whoever walks away from a silent provider gets the dollars back on any page` in [the browser tests](../apps/web/e2e/stranger.e2e.ts), `the payer's app has the first chance, then the dollars go home once` in [provider](../apps/provider/test/keeper.test.ts) |
| The tab moved to a new version of its contract, and the provider no longer looked after the tabs in the old one | The rest of an open tab would have waited until somebody asked for it | A provider closes the tabs of its earlier contracts, too, and the site names the one it knows of | `a tab in an earlier contract is still closed in time, and the two do not touch each other` in [provider](../apps/provider/test/tabs.test.ts) |
| After a new version of the jar, the list of payments asked only the new contract. Older payments were shown as "Not found" | Nobody lost anything, but whoever saw that had to think so. Dollars in an earlier jar had no button to come home | Every payment is looked up in the contract that holds it | `a payment is looked up in the contract that holds it` in [the site](../apps/web/test/jar.test.ts) |
| The first picture of the site waited for a physics engine of 1.6 MB, fifteen seconds on a slow line | Visitors saw a still picture and thought that it was broken | The engine has worked the fall out once, on our computer. The site plays the recording, 72 KB | `never lets a dollar leap, however often somebody presses` in [the site](../apps/web/test/dollars.test.ts) |
| On a computer without a graphics card the moving picture took all of the processor. Buttons on the same page did not react | A visitor who cannot start | Such a computer gets a still picture. On a slow one the picture gets simpler, and then stands still | The browser tests on GitHub, which have no graphics card |
| When the oracles had no price, the library signed without the contract's limit and told nobody but the program that called it, and our app did not look | A price that only the browser had compared, without a word about it | The library builds nothing without a price. The app says why and asks again | `without a price on the ledger nothing is built, unless the person has been told` in [pay](../packages/pay/test/jar.test.ts) |
| A receiver whose account has no line for USDC would have shown the secret in a claim that cannot succeed | The whole payment, if the provider is dishonest | The app asks the dollar's contract first and keeps the secret | `an account that cannot take dollars is known before a secret is shown` in [pay](../packages/pay/test/jar.test.ts) |
| The script for the main network tied the jar to its price guard for ever without asking the guard once | A jar whose price check does not work | It asks all three oracles before anything is paid, and the guard before the jar is made. It stops when one is silent or 2% from the market | `pnpm mainnet:proof deploy` |

## In what we had chosen

Two outside reviews of 26 and 27 December called these holes. One was a setting of ours, and the other is a rule of Lightning that we did not guard well enough.

| What was wrong | What could happen | What we did |
|---|---|---|
| A provider had 48 hours after its promise, everywhere | It could keep a payer's dollars for two days and watch the price | 5 hours on the test network, twice the longest life of a Lightning payment there. `refundSeconds` follows the network in use |
| Nothing asked whether a scanned bill might be paid already | Somebody pays an old bill once more, and a dishonest provider that knows its secret collects for nothing | A bill older than ten minutes is refused until the person says that nobody has paid it, in the library, so for every wallet that uses it. We also looked at asking the shop's node with a small part of the payment. LND refuses a part of a bill that is paid, but LDK, as we read its code, keeps it waiting like any other. The answer would have been a false comfort, so we left it out |

## In what we said

A reviewer who did not know the project went through every sentence. These were not true, and are corrected:

- The site said that a stolen allowance costs one day's limit "and never more". The limit starts again each day until the key is taken away.
- "67 of 67 claims hold" did not mention the checks that could not be made. Now they are counted and named.
- The README said that the check in your browser never asks our server. It never asks our provider, but the site passes on the answers of two services that do not answer browsers.
- "1,398 web services" were 1,398 addresses at 170 hosts.
- The fee was "1%" everywhere. On a purchase of one cent from a tab it is about 10%, because it is never less than 2 sats.
- The README said that a payment was $1.51 and took 13 seconds. Its transaction said $0.50. The table was typed by hand, and now it is written from the evidence and the ledger.
- The site named the hash of a bill "this secret". A hash is public, and the secret is what fits it.
- It gave the provider's own time for a purchase from a tab, 0.3 seconds. The buyer waits about 0.6.
- It counted a million sellers of Square among the shops that take bitcoin, without saying that they get dollars unless they ask for bitcoin.
- SECURITY.md said that a provider loses a payment only after two days offline. For a tab it is one hour.
- It said that nobody but a provider that had promised in time could collect twice for one bill. The jar does not know bills that were paid elsewhere.
- It did not say that Circle can freeze its dollars inside our contracts, too.
- It said that the code of the jar was byte for byte the file that GitHub builds. Four of the five contracts were. The jar had been built on Windows, where the compiler puts three small functions in another order: the same code, and another file. `pnpm verify` found it on the day this repository became public. Version 2.1.1 on the ledger is the very file from GitHub.

## On the live site

The [live check](https://github.com/mohamedwael201193/leyden/actions/workflows/live.yml) runs every twelve hours as a stranger would (every six until 31 December). These runs were red, and this is why (times are UTC):

| Runs | Why |
|---|---|
| Six, from 25 December 00:40 to 26 December 06:29 | This repository was private, and GitHub answered 404 for the contract files of its own releases. Nothing was wrong with a payment |
| In the last of those six, and on 26 December 18:23 | The site was already the new version, and `main` was not. The old tests looked for screens that had moved. Now `main` follows in the same step |
| 26 December 18:59 | A test used our library before it was built |
| 26 December 19:07 | A real fault: on a computer without a graphics card the drawing on the first screen held up the whole page. Such a computer now gets a still picture |
| 31 December 12:27 and 18:24 | A real fault: our provider had run out of test bitcoin. Every payment to an address outside takes some away, and our own check made most of those payments. The demo customer now pays the provider back by itself when its channel runs low (`apps/provider/src/refill.ts`), and the check spends less |

On 30 December 12:28 one test waited 30 seconds for a new account while the Stellar test network was slow to answer. Nothing was wrong with a payment.

On 31 December the fresh clone failed once on macOS. The test of two copies at one payment counted the coins a moment before the change was written down. No coin was lost: it now waits for the change, and still fails if one is missing.

On 31 December we also found a network that could not reach our provider's host at all, so the site opened there and could not pay. The site now has a second road to it (`apps/web/src/lib/road.ts`).

The [fresh clone](https://github.com/mohamedwael201193/leyden/actions/workflows/clone.yml) of 30 December failed on Windows: the script asked a second Stellar server for a transaction that only the first one had seen yet. It now waits for it. On 31 December we found the same gap in the site, where an allowance could be ready and the page did not see it yet. That may also be what the test of 30 December ran into.

On 26 December the main branch was also red for half an hour, from 21:08 to 21:38. The jar had got a new version number, and the lock file of the allowance still had the old one, so a fresh clone did not build. Every push checks that now.

## What nobody has looked at yet

- The tab, the price guard and the second key are younger than the rest. An outside reviewer read them at the end, with tests, and found the two faults of the guard above.
- Nobody has tried them with real money.
- What we know and have not solved is in [Known limits](../SECURITY.md#known-limits).
