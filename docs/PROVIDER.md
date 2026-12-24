# Run your own provider

You do not need this to try Leyden: `pnpm dev` and every demo command use the live provider. This page is for somebody who wants to be a second one. It takes about half an hour on the test networks, most of it waiting for blocks.

A provider needs three things: a Stellar account with some XLM and a USDC line, a Lightning node with a channel, and a machine that stays on.

## 1. Build the image

The image holds the provider and its Lightning node. The first build compiles the node and takes about ten minutes.

```bash
docker build -t leyden .
```

## 2. Make the secrets and the settings

```bash
docker run --rm leyden node dist/door.js keys > provider.env
cat >> provider.env <<'END'
JAR_CONTRACT=CDXVI4WJ2ZOZGRMPJEUR6ZNEDY3NHJUSUZTYULUS4CZ2I2BQQE7SZBCD
LIGHTNING=mutinynet
LN_ESPLORA=https://mutinynet.com/api
LN_DIR=data/lightning
END
```

`provider.env` now holds the key to the provider's dollars and to its bitcoin. Keep it out of git. Every other setting has a default, listed in [`apps/provider/.env.example`](../apps/provider/.env.example).

## 3. Prepare the Stellar account

This asks the test network's faucet for XLM and opens the USDC line. It needs the repository, not the image.

```bash
pnpm install && pnpm --filter @leyden/pay build
export $(grep PROVIDER_SECRET provider.env) && pnpm --filter @leyden/provider account
```

To let people receive, the account also needs USDC. Circle's faucet gives test USDC at [faucet.circle.com](https://faucet.circle.com).

## 4. Start it

```bash
docker run -d --name leyden --env-file provider.env -v leyden:/app/data -p 8787:8787 leyden
curl -s localhost:8787/api/status
```

The status says `"ready": false` with a reason, because the node has no channel yet.

## 5. Give the node a channel

```bash
docker exec leyden node dist/door.js address      # send test bitcoin here from faucet.mutinynet.com
docker exec leyden node dist/door.js info         # wait until onchain_spendable_sats shows it, one block is 30 seconds
docker exec leyden node dist/door.js channel 02465ed5be53d04fde66c9418ff14a5f2267723810176c9212b722e542dc1afb1b@45.79.52.207:9735 500000
```

That peer is the public faucet's own node, which is well connected on Mutinynet. After a few blocks `/api/status` says `"ready": true` and `canSendSats` shows what it can pay. Each payment it makes for somebody also lets it receive that much.

## 6. Point the site and the demos at it

```bash
VITE_API_URL=http://localhost:8787 pnpm dev
PROVIDER_URL=http://localhost:8787 pnpm demo
```

For a public address, set `ALLOWED_ORIGINS` to your site and `TRUST_PROXY=1` behind a host's proxy. For more than a trial, set `DATABASE_URL` and `LN_DATABASE_URL` to a Postgres database that is backed up: the Lightning node's state is money.

## What it earns and what it can lose

It earns 1% of every payment (`FEE_BPS=100`) and pays the Lightning routing fee and a small Stellar network fee out of it. What it can lose, and how the limits bound that, is in [ARCHITECTURE.md](ARCHITECTURE.md#what-the-provider-risks).

## Tested how

- The regtest run in CI starts two real nodes, opens a channel, and holds, takes and returns payments, also after a sudden stop: [`lightning/test/regtest.mjs`](../lightning/test/regtest.mjs).
- The live provider runs this same image.
