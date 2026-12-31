import { Jar } from "@leyden/pay";
import { Chain } from "./chain.ts";
import { childEnv, NodeChild } from "./child.ts";
import { readConfig } from "./config.ts";
import { postgres, sqlite } from "./databases.ts";
import { Engine } from "./engine.ts";
import { HealthDesk } from "./health.ts";
import { LightNode } from "./light.ts";
import { takeOver } from "./handover.ts";
import { Receiver } from "./inbound.ts";
import { buildHttp } from "./http.ts";
import { NodeDoor } from "./node.ts";
import { PriceDesk } from "./price.ts";
import { Customer } from "./customer.ts";
import { House } from "./house.ts";
import { makeQuote } from "./quotes.ts";
import { Refill } from "./refill.ts";
import { Richard } from "./richard.ts";
import { Keeper } from "./keeper.ts";
import { Scanner } from "./scanner.ts";
import { Shop } from "./shop.ts";
import { Tabs } from "./tabs.ts";
import { checkContract, SqlStore } from "./store.ts";
import { consoleLog as log, realClock as clock, reasonOf } from "./tools.ts";

async function main(): Promise<void> {
  const config = readConfig(process.env);
  const { stellar, lightning, limits } = config;
  const database = config.databaseUrl === undefined ? sqlite(config.sqlitePath) : postgres(config.databaseUrl, log);
  const store = await SqlStore.open(database);
  await checkContract(store, stellar.contract, stellar.key.publicKey());
  const ledger = new Chain(stellar);
  await ledger.checkNetwork();

  const child = lightning.binary === undefined ? null : new NodeChild(lightning.binary, childEnv(process.env, lightning), log);
  child?.start();

  const light = lightning.ecash === null ? null : await LightNode.open(database, lightning.ecash, clock, log);
  const node = light ?? new NodeDoor(lightning.url, lightning.token);
  const prices = new PriceDesk(clock, log);
  const health = new HealthDesk(node, ledger, stellar.minXlm, clock, log);
  const engine = new Engine({
    store,
    ledger,
    node,
    clock,
    log,
    config: {
      provider: stellar.key.publicKey(),
      maxBlocks: lightning.maxBlocks,
      paymentRoom: lightning.paymentRoom,
      maxOpenStroops: limits.maxOpenStroops,
      wayBps: lightning.wayBps,
      ...(config.house ? { house: config.house.key.publicKey() } : {}),
    },
  });
  const receiver = new Receiver({
    store,
    ledger,
    node,
    prices,
    clock,
    log,
    config: {
      provider: stellar.key.publicKey(),
      contract: stellar.contract,
      token: stellar.token,
      minStroops: limits.minStroops,
      maxStroops: limits.maxStroops,
      maxOpenStroops: limits.maxOpenStroops,
      feeBps: limits.feeBps,
      windowSeconds: config.receive.windowSeconds,
      invoiceSeconds: config.receive.invoiceSeconds,
      finalBlocks: config.receive.finalBlocks,
      blockSeconds: lightning.blockSeconds,
    },
  });
  const tabOffer = config.tab;
  const tabsIn = (contract: string): Promise<Tabs> =>
    Tabs.open({ config: { ...config, tab: { minStroops: 0, maxStroops: 0, ...tabOffer, contract } }, db: database, store, ledger: ledger.tabs(contract), node, health, prices, clock, log });
  const tabs = tabOffer ? await tabsIn(tabOffer.contract) : null;
  // Nobody can buy from these any more. They are here so that what is left on them goes home in time.
  const earlier = await Promise.all((tabOffer?.earlier ?? []).map(tabsIn));
  const allTabs = tabs ? [tabs, ...earlier] : [];
  const keeper = await Keeper.open({ db: database, ledger, acceptSeconds: limits.acceptSeconds, clock, log });
  const scanner = new Scanner({ feed: ledger, store, engine, keeper, clock, log });
  const customer = config.demo ? await Customer.open(database, { mintUrl: config.shop.mintUrl, ...config.demo }, clock, log) : null;
  const shop = new Shop(config, prices, log, customer);
  const house = config.house
    ? await House.open({
        config: config.house,
        db: database,
        store,
        engine,
        jar: new Jar({ rpcUrl: stellar.rpcUrl, networkPassphrase: stellar.passphrase, contract: stellar.contract, token: stellar.token }),
        quote: (invoice) => makeQuote({ config, store, ledger, node, health, prices, tabs, clock }, invoice, false),
        clock,
        log,
      })
    : null;
  const richard = stellar.network === "testnet" ? await Richard.open(shop, database, new URL(config.publicUrl).host, stellar.key.secret(), clock) : null;
  const http = await buildHttp({ config, store, ledger, node, engine, receiver, health, prices, shop, customer, house, tabs, richard, clock, log });

  const over = new AbortController();
  // Wallets find us on the ledger. Without a bond there are no quotes, but open payments still have to be finished. When
  // several providers join in the same moment, only one of them gets the next place on the list, and the others ask again.
  const announce = async (): Promise<boolean> => {
    try {
      const opened = await ledger.openShop(config.publicUrl, BigInt(stellar.bondStroops));
      if (opened !== null) log("our address and our bond are on the ledger", { tx: opened, url: config.publicUrl });
      return true;
    } catch (e) {
      log("our bond is not on the ledger yet", { reason: reasonOf(e) });
      return false;
    }
  };
  if (!(await announce())) {
    void (async () => {
      for (let wait = 5000; ; wait = Math.min(wait * 2, 300_000)) {
        await clock.sleep(wait, over.signal);
        if (over.signal.aborted || (await announce())) return;
      }
    })();
  }

  const open = await engine.resume();
  const receiving = await receiver.resume();
  const buying = (await Promise.all(allTabs.map((t) => t.resume()))).reduce((a, n) => a + n, 0);
  scanner.start();
  // The contract and its code live on the ledger for as long as somebody pays for their place.
  const stay = (): void => {
    ledger.stay().then(
      (tx) => {
        if (tx !== null) log("paid for two more months of the contract", { tx });
      },
      (e: unknown) => {
        log("the contract's place on the ledger could not be looked at", { reason: reasonOf(e) });
      },
    );
  };
  stay();
  setInterval(stay, 12 * 3_600_000).unref();
  if (house) {
    // A database that does not answer for a moment must not end the program.
    const sweep = (): void => {
      house.sweep().catch((e: unknown) => {
        log("the payments of the house could not be looked at", { reason: reasonOf(e) });
      });
    };
    setInterval(sweep, 60_000).unref();
  }
  // Only a node of our own can be refilled this way, and only with test money.
  const refill = customer && node instanceof NodeDoor ? new Refill(health, node, customer, clock, log) : null;
  if (refill) {
    setInterval(() => {
      refill.tend().catch((e: unknown) => {
        log("the refill could not be looked at", { reason: reasonOf(e) });
      });
    }, 60_000).unref();
  }
  setInterval(() => {
    keeper.tend().catch((e: unknown) => {
      log("the locks that nobody took could not be looked at", { reason: reasonOf(e) });
    });
  }, 15_000).unref();
  const tend = (): void => {
    for (const t of allTabs) {
      t.tend().catch((e: unknown) => {
        log("the tabs could not be looked at", { reason: reasonOf(e) });
      });
    }
  };
  tend();
  setInterval(tend, 30_000).unref();
  await http.listen({ host: config.host, port: config.port });
  log("the provider is running", {
    port: config.port,
    network: stellar.network,
    lightning: lightning.name,
    wallet: light ? "ecash" : "node",
    account: stellar.key.publicKey(),
    contract: stellar.contract,
    feeBps: limits.feeBps,
    continued: open,
    receiving,
    buying,
  });

  // The node stops after the workers, because their current step may still need its answer.
  let resting: Promise<void> | null = null;
  const rest = (): Promise<void> =>
    (resting ??= Promise.all([scanner.stop(), engine.stop(), receiver.stop(), ...allTabs.map((t) => t.stop()), light?.stop()]).then(() => child?.stop()));
  takeOver(store, clock, over.signal, {
    step: async () => {
      log("a newer copy is here, handing over the node");
      await rest();
      log("handed over");
    },
    // Without the node this copy is of no use. Leaving makes the host start a complete one.
    alone: () => {
      log("the newer copy fell silent, leaving so that the host starts a fresh one");
      process.exit(1);
    },
  }).catch((e: unknown) => {
    log("the handover was not clean", { reason: reasonOf(e) });
  });

  let stopping = false;
  const stop = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    over.abort();
    log("stopping", { signal });
    await http.close();
    await rest();
    await store.close();
    process.exit(0);
  };
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      stop(signal).catch((e: unknown) => {
        log("the stop was not clean", { reason: reasonOf(e) });
        process.exit(1);
      });
    });
  }
}

main().catch((e: unknown) => {
  log("the provider cannot start", { reason: reasonOf(e) });
  process.exit(1);
});
