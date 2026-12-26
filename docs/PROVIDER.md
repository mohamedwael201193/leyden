# Run your own provider

You do not need this to try Leyden: `pnpm dev` and every demo command use the live providers. This page is for somebody who wants to be the next one. There are two ways.

| | With ecash | With a Lightning node |
|---|---|---|
| Time | Ten minutes | Half an hour, most of it waiting for blocks |
| You need | A Stellar account and a few coins at a Cashu mint | A Stellar account and a node with a channel |
| It can | Pay shops | Pay shops and receive for others |
| Who keeps your bitcoin | The mint. Never give it more than you can lose | You |

## Is it worth it?

A provider lends bitcoin for some seconds and gets dollars for it, 1% more than the bitcoin is worth. For a coffee of $5 that is five cents.

| | Measured on testnet |
|---|---|
| Your bitcoin is away | About ten seconds, then you hold the dollars |
| Network fees for your promise and your claim | 0.030 XLM together, a third of a cent |
| So a payment through the jar pays off | From about $0.35, before Lightning's own fee and what it costs you to buy bitcoin back. Smaller things belong on a tab, where a hundred purchases need one claim. There the fee is at least 2 sats each |
| What waits in the contract | One dollar, and a tenth of what you want to have open at once |

Every payment out leaves you with dollars in place of bitcoin, and every payment in does the opposite. Whoever serves both kinds of customers trades less on an exchange. What it costs you to buy bitcoin back, Lightning's own fee (nothing or one sat for our test payments) and the [two risks](ARCHITECTURE.md#what-the-provider-risks) are yours to weigh. We have no numbers from a main network.

## What you need

Both ways need a machine that stays on, and a bond in the contract: one dollar for the place on the list, and a tenth of what you want to have open at once. It is yours. You can take the free part out at any time, and everything when you leave the list.

## The short way: ecash

```bash
pnpm install && pnpm --filter @leyden/pay build
cd apps/provider
node src/door.ts keys | head -1 > .env      # a new Stellar key. Keep this file out of git
cat >> .env <<'END'
JAR_CONTRACT=CDVRH6GKGBICR2RRX6H62R37EEJR3KTDGBS3D2QD4NBQVAPZGXXQL2GZ
TAB_CONTRACT=CCC3LOBZF234XBURTT6AILI4N7EQNCLWRRJCQIRQLU6PHSCXMEPN6ZPK
LIGHTNING=mutinynet
LIGHTNING_WALLET=ecash
ECASH_MINT_URL=https://cashu.mutinynet.com
END
pnpm account                                # test XLM, a USDC line and $40 of test dollars
pnpm fill 20000                             # an invoice. Whoever pays it fills your purse
pnpm dev                                    # http://localhost:8787
```

You can pay that invoice with Leyden itself: open the [app](https://leyden-pay.vercel.app/app) and paste it.

At its first start it puts its address and its bond on the ledger. For others to reach it, set `PUBLIC_URL` to an https address of your machine. From then on every wallet that reads the list can ask it for a price. `curl localhost:8787/api/status` says what is still missing.

## The long way: your own node

### 1. Build the image

The image holds the provider and its Lightning node. The first build compiles the node and takes about ten minutes.

```bash
docker build -t leyden .
```

### 2. Make the secrets and the settings

```bash
docker run --rm leyden node dist/door.js keys > provider.env
cat >> provider.env <<'END'
JAR_CONTRACT=CDVRH6GKGBICR2RRX6H62R37EEJR3KTDGBS3D2QD4NBQVAPZGXXQL2GZ
TAB_CONTRACT=CCC3LOBZF234XBURTT6AILI4N7EQNCLWRRJCQIRQLU6PHSCXMEPN6ZPK
LIGHTNING=mutinynet
LN_ESPLORA=https://mutinynet.com/api
LN_DIR=data/lightning
END
```

`provider.env` now holds the key to the provider's dollars and to its bitcoin. Keep it out of git. Every other setting has a default, listed in [`apps/provider/.env.example`](../apps/provider/.env.example).

### 3. Prepare the Stellar account

This asks the test network's faucet for XLM, opens the USDC line and buys test dollars for the bond. It needs the repository, not the image.

```bash
pnpm install && pnpm --filter @leyden/pay build
export $(grep PROVIDER_SECRET provider.env) && pnpm --filter @leyden/provider account 100
```

The bond takes $25 of it. The rest is what you can put in the jar for people who receive.

### 4. Start it

```bash
docker run -d --name leyden --env-file provider.env -v leyden:/app/data -p 8787:8787 leyden
curl -s localhost:8787/api/status
```

The status says `"ready": false` with a reason, because the node has no channel yet.

### 5. Give the node a channel

```bash
docker exec leyden node dist/door.js address      # send test bitcoin here from faucet.mutinynet.com
docker exec leyden node dist/door.js info         # wait until onchain_spendable_sats shows it, one block is 30 seconds
docker exec leyden node dist/door.js channel 02465ed5be53d04fde66c9418ff14a5f2267723810176c9212b722e542dc1afb1b@45.79.52.207:9735 500000
```

That peer is the public faucet's own node, which is well connected on Mutinynet. After a few blocks `/api/status` says `"ready": true` and `canSendSats` shows what it can pay. Each payment it makes for somebody also lets it receive that much.

### 6. Point the site and the demos at it

```bash
VITE_API_URL=http://localhost:8787 pnpm dev
PROVIDER_URL=http://localhost:8787 pnpm demo
```

For a public address, set `ALLOWED_ORIGINS` to your site and `TRUST_PROXY=1` behind a host's proxy. For more than a trial, set `DATABASE_URL` and `LN_DATABASE_URL` to a Postgres database that is backed up: the Lightning node's state is money.

## Pay for your visitors

`HOUSE_SECRET` is the key of a second account of yours. With it, `POST /api/house` with an invoice of up to `HOUSE_MAX_SATS` puts that account's dollars into the jar for it, and the usual payment follows. It is for people who want to see a payment and have no Stellar wallet. At most `HOUSE_PER_DAY` of them arrive in a day. Ten times as many may be tried, because a failed one costs only network fees, and nobody should be able to close the house with invoices that cannot be paid. Each address on the internet gets three. Dollars that nobody promises for come back by themselves. The rules are in [`house.ts`](../apps/provider/src/house.ts) and its [tests](../apps/provider/test/house.test.ts).

Two or three providers can share one machine and one port, each with its own account and database: see the first lines of [`two.ts`](../apps/provider/src/two.ts).

## What it earns and what it can lose

It earns 1% of every payment (`FEE_BPS=100`) and pays the Lightning routing fee and a small Stellar network fee out of it. A promise that it breaks costs a tenth of that payment, out of the bond. What it can lose, and how the limits bound that, is in [ARCHITECTURE.md](ARCHITECTURE.md#what-the-provider-risks).

## Tested how

- The regtest run in CI starts two real nodes, opens a channel, and holds, takes and returns payments, also after a sudden stop: [`lightning/test/regtest.mjs`](../lightning/test/regtest.mjs).
- Tests let the ecash purse lose answers at the worst moments, stop in the middle and start again: [`light.test.ts`](../apps/provider/test/light.test.ts).
- Both live providers run this same image, behind one door: [`two.ts`](../apps/provider/src/two.ts).
