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

## In what we said

A reviewer who did not know the project went through every sentence. These were not true, and are corrected:

- The site said that a stolen allowance costs one day's limit "and never more". The limit starts again each day until the key is taken away.
- "67 of 67 claims hold" did not mention the checks that could not be made. Now they are counted and named.
- The README said that the check in your browser never asks our server. It never asks our provider, but the site passes on the answers of two services that do not answer browsers.
- "1,398 web services" were 1,398 addresses at 170 hosts.
- The fee was "1%" everywhere. On a purchase of one cent from a tab it is about 10%, because it is never less than 2 sats.

## What nobody has looked at yet

- The tab, the price guard and the second key are younger than the rest. They were reviewed while they were made and read once more by an outsider at the end. A deeper attack on them was begun and not finished.
- Nobody has tried them with real money.
- What we know and have not solved is in [Known limits](../SECURITY.md#known-limits).
