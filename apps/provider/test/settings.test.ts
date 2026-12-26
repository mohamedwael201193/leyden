import { Keypair } from "@stellar/stellar-sdk";
import { writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { childEnv, NodeChild } from "../src/child.ts";
import { readConfig } from "../src/config.ts";

const secret = Keypair.random().secret();
const env = {
  JAR_CONTRACT: "CAOQNMXES6T6AZJ7WZRT3IIPFR7QQDLBL2HRZVK22CKVE77NWKJRLN4E",
  PROVIDER_SECRET: secret,
  LN_TOKEN: "a-long-enough-test-token",
};

test("the defaults are Stellar testnet and Mutinynet", () => {
  const c = readConfig({ ...env, TOKEN_CONTRACT: "" });
  expect(c.stellar.token).toBe("CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA");
  expect(c.lightning).toMatchObject({ name: "mutinynet", invoiceNetwork: "signet", maxBlocks: 288, paymentRoom: 16_560 });
  expect(readConfig({ ...env, LIGHTNING: "regtest" }).lightning.maxBlocks).toBe(144);
});

test("wrong settings are named without their values", () => {
  let message = "";
  try {
    readConfig({ ...env, PROVIDER_SECRET: `${secret}x`, LN_TOKEN: "short-secret" });
  } catch (e) {
    message = String(e);
  }
  expect(message).toMatch(/PROVIDER_SECRET.*LN_TOKEN/);
  expect(message).not.toContain(secret);
  expect(message).not.toContain("short-secret");
});

test("real dollars never meet test bitcoin", () => {
  const rpc = { STELLAR_RPC_URL: "https://rpc.example" };
  expect(() => readConfig({ ...env, ...rpc, STELLAR_NETWORK: "mainnet" })).toThrow(/both be mainnet/);
  expect(() => readConfig({ ...env, LIGHTNING: "mainnet" })).toThrow(/both be mainnet/);
  expect(() => readConfig({ ...env, STELLAR_NETWORK: "mainnet", LIGHTNING: "mainnet" })).toThrow(/STELLAR_RPC_URL/);
  expect(() => readConfig({ ...env, LN_MAX_BLOCKS: "4000" })).toThrow(/REFUND_SECONDS/);
});

test("a payer waits no longer for a broken promise than Lightning needs", () => {
  const wait = (more: Record<string, string>): number => readConfig({ ...env, ...more }).limits.refundSeconds;
  const real = { STELLAR_RPC_URL: "https://rpc.example", STELLAR_NETWORK: "mainnet", LIGHTNING: "mainnet", PUBLIC_URL: "https://p.example" };
  expect(wait({})).toBe(5 * 3600);
  expect(wait(real)).toBe(48 * 3600);
  expect(wait({ REFUND_SECONDS: "20000" })).toBe(20_000);
  // A mint decides by itself how long a payment may stay open, so a provider without a node needs more.
  expect(wait({ LIGHTNING_WALLET: "ecash", ECASH_MINT_URL: "https://mint.example" })).toBe(94_320);
  // Longer than the longest payment, in every case.
  for (const more of [{}, real]) expect(readConfig({ ...env, ...more }).lightning.paymentRoom).toBeLessThan(wait(more));
  expect(() => readConfig({ ...env, REFUND_SECONDS: "9000" })).toThrow(/too short/);
});

test("the Lightning node learns only what it needs", () => {
  const given = { ...env, LN_SEED: "ab", DATABASE_URL: "postgres://x", LN_RGS: "", LN_BIN: "node", SHOP_LN_TOKEN: "s" };
  expect(childEnv(given, readConfig(given).lightning)).toEqual({
    LN_NETWORK: "signet", LN_TOKEN: env.LN_TOKEN, LN_HTTP: "127.0.0.1:9740", LN_SEED: "ab",
  });
});

test("a node that dies starts again, and a stop is final", async () => {
  const dir = await mkdtemp(join(tmpdir(), "leyden-"));
  const file = join(dir, "starts");
  writeFileSync(file, "");
  // Any program does. This one notes its start and ends at once.
  const code = `require("fs").appendFileSync(${JSON.stringify(file)}, "x")`;
  const child = new NodeChild(process.execPath, { NODE_OPTIONS: `--require=${write(dir, code)}` }, () => undefined, 20);
  child.start();
  await expect.poll(async () => (await readFile(file, "utf8")).length, { timeout: 10_000 }).toBeGreaterThan(2);
  await child.stop();
  await new Promise((done) => setTimeout(done, 300));
  const starts = (await readFile(file, "utf8")).length;
  await new Promise((done) => setTimeout(done, 500));
  expect((await readFile(file, "utf8")).length).toBe(starts);
  await rm(dir, { recursive: true, force: true });
});

function write(dir: string, code: string): string {
  const path = join(dir, "start.cjs");
  writeFileSync(path, code);
  return path.replaceAll("\\", "/");
}

test("a provider without a node needs a mint, and one with a node needs its token", () => {
  const rest = { ...env, LN_TOKEN: "" };
  expect(() => readConfig(rest)).toThrow(/LN_TOKEN/);
  expect(() => readConfig({ ...rest, LIGHTNING_WALLET: "ecash" })).toThrow(/ECASH_MINT_URL/);
  const light = readConfig({ ...rest, LIGHTNING_WALLET: "ecash", ECASH_MINT_URL: "https://mint.example/" });
  expect(light.lightning.ecash).toBe("https://mint.example");
  // It cannot collect what the demo shop earned, because that is the same kind of wallet.
  expect(light.demo).toBeNull();
  expect(readConfig(env).lightning.ecash).toBeNull();
});

test("the bond covers at least one payment", () => {
  expect(() => readConfig({ ...env, BOND_STROOPS: "24999999" })).toThrow(/BOND_STROOPS/);
});
