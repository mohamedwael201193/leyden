// Runs two real copies of this node on a private Bitcoin network and checks every promise the provider relies on.
// The important one: a held payment survives a sudden stop of the node, and can still be taken or sent back.
//
//   node lightning/test/regtest.mjs <path to leyden-lightning>      (bitcoind must be on the PATH)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const BINARY = resolve(process.argv[2] ?? "target/debug/leyden-lightning");
const ROOT = mkdtempSync(join(tmpdir(), "leyden-regtest-"));
const RPC = 18943;
const running = new Set();

function run(name, command, args, env = {}) {
  const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  const lines = [];
  const read = (chunk) => lines.push(...String(chunk).split("\n").filter(Boolean));
  child.stdout.on("data", read);
  child.stderr.on("data", read);
  running.add(child);
  const over = new Promise((done) => child.once("exit", done)).then(() => running.delete(child));
  return { name, child, lines, over };
}

async function until(what, look, seconds = 60) {
  const end = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < end) {
    try {
      const seen = await look();
      if (seen) return seen;
    } catch (e) {
      last = e;
    }
    await sleep(250);
  }
  throw new Error(`waited ${seconds} s for: ${what}${last ? ` (${last.message})` : ""}`);
}

async function bitcoin(method, ...params) {
  const r = await fetch(`http://127.0.0.1:${RPC}/`, {
    method: "POST",
    headers: { authorization: `Basic ${Buffer.from("leyden:leyden").toString("base64")}` },
    body: JSON.stringify({ jsonrpc: "1.0", id: 1, method, params }),
  });
  const { result, error } = await r.json();
  if (error) throw new Error(`${method}: ${error.message}`);
  return result;
}
const mine = async (blocks) => bitcoin("generatetoaddress", blocks, await bitcoin("getnewaddress"));

class LightningNode {
  constructor(name, port) {
    Object.assign(this, { name, port, seed: randomBytes(64).toString("hex"), token: randomBytes(16).toString("hex") });
  }
  async start() {
    this.process = run(this.name, BINARY, [], {
      LN_NETWORK: "regtest",
      LN_SEED: this.seed,
      LN_TOKEN: this.token,
      LN_DIR: join(ROOT, this.name),
      LN_HTTP: `127.0.0.1:${this.port}`,
      LN_LISTEN: `127.0.0.1:${this.port + 1}`,
      LN_BITCOIND_HOST: "127.0.0.1",
      LN_BITCOIND_PORT: String(RPC),
      LN_BITCOIND_USER: "leyden",
      LN_BITCOIND_PASS: "leyden",
    });
    this.info = await until(`${this.name} to start`, async () => {
      const info = await this.ask("/info");
      return info.running && info;
    });
  }
  /** Like a power cut: no goodbye, nothing saved on the way out. */
  async cut() {
    this.process.child.kill("SIGKILL");
    await this.process.over;
  }
  async ask(path, body, wanted = 200) {
    const r = await fetch(`http://127.0.0.1:${this.port}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(20_000),
    });
    const answer = await r.json();
    if (r.status !== wanted) throw new Error(`${this.name}${path}: ${r.status} ${JSON.stringify(answer)}`);
    return answer;
  }
  status = async (hash) => (await this.ask(`/payment/${hash}`)).status;
}

const newSecret = () => {
  const secret = randomBytes(32);
  return { secret: secret.toString("hex"), hash: createHash("sha256").update(secret).digest("hex") };
};
const done = (text) => console.log(`ok  ${text}`);

async function main() {
  run("bitcoind", "bitcoind", ["-regtest", `-datadir=${ROOT}`, `-rpcport=${RPC}`, "-rpcuser=leyden", "-rpcpassword=leyden", "-fallbackfee=0.0001", "-listen=0", "-txindex=1"]);
  await until("bitcoind", () => bitcoin("getblockchaininfo"));
  await bitcoin("createwallet", "miner");
  await mine(101);

  const provider = new LightningNode("provider", 19740);
  const wallet = new LightningNode("wallet", 19750);
  await Promise.all([provider.start(), wallet.start()]);
  for (const node of [provider, wallet]) await bitcoin("sendtoaddress", (await node.ask("/address", {})).address, 0.1);
  await mine(6);
  await until("the wallet to see its coins", async () => (await wallet.ask("/info")).onchain_spendable_sats > 1_000_000);
  await wallet.ask("/channel", { node_id: provider.info.node_id, address: `127.0.0.1:${provider.port + 1}`, sats: 1_000_000 });
  await until("the channel's coins", async () => (await bitcoin("getrawmempool")).length > 0);
  await mine(8);
  await until("the channel", async () => (await wallet.ask("/info")).channels.some((c) => c.usable));
  done("two nodes with a channel between them");

  const hold = async (msat) => {
    const s = newSecret();
    const { invoice } = await provider.ask("/hold", { hash: s.hash, msat, note: "test", expiry: 600, final_blocks: 144 });
    return { ...s, invoice };
  };
  const pay = (invoice) => wallet.ask("/pay", { invoice, max_fee_msat: 10_000, max_blocks: 1000 });
  const reach = (node, hash, status) => until(`${node.name} to say ${status}`, async () => (await node.status(hash)) === status);

  const plain = await hold(5_000_000);
  await pay(plain.invoice);
  await reach(provider, plain.hash, "held");
  const seen = await provider.ask(`/payment/${plain.hash}`);
  assert.equal(seen.amount_msat, 5_000_000);
  assert.ok(seen.claim_deadline - seen.height >= 100, "enough blocks to claim");
  assert.equal(await wallet.status(plain.hash), "pending");
  done("an arriving payment waits, with its amount and its deadline");

  await provider.ask("/claim", { secret: newSecret().secret });
  assert.equal(await provider.status(plain.hash), "held");
  done("a wrong secret takes nothing");

  await provider.ask("/claim", { secret: plain.secret });
  await reach(wallet, plain.hash, "succeeded");
  assert.equal((await wallet.ask(`/payment/${plain.hash}`)).secret, plain.secret);
  await reach(provider, plain.hash, "succeeded");
  assert.equal((await provider.ask("/claim", { secret: plain.secret })).status, "succeeded");
  done("the right secret takes it, the payer gets the secret as a receipt, and asking twice is harmless");

  await provider.ask("/hold", { hash: plain.hash, msat: 1000, note: "again", expiry: 600, final_blocks: 144 }, 400);
  assert.equal((await pay(plain.invoice)).status, "succeeded");
  done("a hash is never used twice, and a paid invoice is never paid twice");

  const sentBack = await hold(6_000_000);
  await pay(sentBack.invoice);
  await reach(provider, sentBack.hash, "held");
  assert.equal((await provider.ask(`/fail/${sentBack.hash}`, {})).status, "failed");
  await reach(wallet, sentBack.hash, "failed");
  done("a payment that is let go returns to its payer");

  const [taken, returned] = [await hold(7_000_000), await hold(8_000_000)];
  for (const p of [taken, returned]) {
    await pay(p.invoice);
    await reach(provider, p.hash, "held");
  }
  await provider.cut();
  await provider.start();
  for (const p of [taken, returned]) assert.equal(await provider.status(p.hash), "held");
  assert.equal((await provider.ask(`/payment/${taken.hash}`)).amount_msat, 7_000_000);
  done("after a sudden stop the node still knows both held payments");

  await until("the channel after the stop", async () => (await provider.ask("/info")).channels.some((c) => c.usable));
  await provider.ask("/claim", { secret: taken.secret });
  await reach(wallet, taken.hash, "succeeded");
  await reach(provider, taken.hash, "succeeded");
  assert.equal((await provider.ask(`/fail/${returned.hash}`, {})).status, "failed");
  await reach(wallet, returned.hash, "failed");
  done("after a sudden stop one can still be taken and the other still be sent back");

  const own = await wallet.ask("/invoice", { msat: 1_000_000, note: "coffee", expiry: 600 }).then((a) => a.invoice);
  await until("room to pay back", async () => (await provider.ask("/info")).can_send_msat > 1_100_000);
  await provider.ask("/pay", { invoice: own, max_fee_msat: 10_000, max_blocks: 1000 });
  await until("the provider to pay", async () => {
    const info = await wallet.ask("/info");
    return info.can_send_msat > 0 && (await provider.ask("/pay", { invoice: own, max_fee_msat: 10_000, max_blocks: 1000 })).status === "succeeded";
  });
  done("the provider pays an ordinary invoice, once");

  const r = await fetch(`http://127.0.0.1:${provider.port}/info`);
  assert.equal(r.status, 401);
  done("the door stays shut without its token");
}

let code = 0;
try {
  await main();
  console.log("all checks passed");
} catch (e) {
  code = 1;
  console.error(e);
} finally {
  for (const child of running) child.kill("SIGKILL");
  await sleep(500);
  rmSync(ROOT, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(code);
