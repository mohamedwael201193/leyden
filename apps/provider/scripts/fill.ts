// Fills the purse of a provider that pays from ecash: prints an invoice, and whoever pays it gives the provider that much to spend.
//   pnpm --filter @leyden/provider fill 20000        with the provider's own settings
// The running provider finds the payment by itself within a minute.
import { readConfig } from "../src/config.ts";
import { postgres, sqlite } from "../src/databases.ts";
import { LightNode } from "../src/light.ts";
import { consoleLog as log, realClock as clock } from "../src/tools.ts";

const sats = Number(process.argv[2]);
if (!Number.isSafeInteger(sats) || sats < 100) throw new Error("Say how many sats, at least 100.");
const config = readConfig(process.env);
if (config.lightning.ecash === null) throw new Error("This provider has a Lightning node of its own. Only LIGHTNING_WALLET=ecash has a purse.");
const database = config.databaseUrl === undefined ? sqlite(config.sqlitePath) : postgres(config.databaseUrl, log);
const node = await LightNode.open(database, config.lightning.ecash, clock, log);
const have = Math.floor((await node.info()).can_send_msat / 1000);
console.log(`the purse can send ${String(have)} sats now\npay this to add ${String(sats)}:\n\n${await node.bill(sats)}\n`);
console.log(`The mint at ${config.lightning.ecash} keeps this bitcoin. Never give it more than you can lose.`);
await database.close();
