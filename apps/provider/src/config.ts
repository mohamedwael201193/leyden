import { LEAST_BOND } from "@leyden/pay";
import { Asset, Keypair, Networks } from "@stellar/stellar-sdk";
import { z } from "zod";
import { RESERVE } from "./light.ts";

/** Circle's own USDC on each network. */
const USDC = {
  testnet: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  mainnet: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
} as const;
const PASSPHRASE = { testnet: Networks.TESTNET, mainnet: Networks.PUBLIC } as const;
const TESTNET_RPC = "https://soroban-testnet.stellar.org";

/** What each Lightning network is called in an invoice, how fast its blocks come and how long we wait. */
// `refundSeconds` is how long a payer waits at most for a provider that has promised and then stops. It has to be longer than
// the longest life of a Lightning payment, or the provider could pay the shop and lose the dollars. It should not be longer
// than that needs, because until then the provider can wait and see where the price goes.
const LIGHTNING = {
  mainnet: { invoice: "mainnet", node: "bitcoin", blockSeconds: 600, maxBlocks: 144, finalBlocks: 72, refundSeconds: 172_800 },
  // 288 blocks of 30 seconds: a held payment ends within 2.4 hours. A real route here needs about 160.
  // A held incoming payment lasts at least `finalBlocks`: 144 here is 72 minutes.
  mutinynet: { invoice: "signet", node: "signet", blockSeconds: 30, maxBlocks: 288, finalBlocks: 144, refundSeconds: 18_000 },
  signet: { invoice: "signet", node: "signet", blockSeconds: 600, maxBlocks: 144, finalBlocks: 72, refundSeconds: 172_800 },
  testnet: { invoice: "testnet", node: "testnet", blockSeconds: 600, maxBlocks: 144, finalBlocks: 72, refundSeconds: 172_800 },
  regtest: { invoice: "regtest", node: "regtest", blockSeconds: 600, maxBlocks: 144, finalBlocks: 72, refundSeconds: 172_800 },
} as const;

const whole = (fallback: number): z.ZodDefault<z.ZodCoercedNumber> => z.coerce.number().int().nonnegative().default(fallback);
const contract = z.string().regex(/^C[A-Z2-7]{55}$/, "must be a contract address (C...)");
const url = z.url().transform((u) => u.replace(/\/+$/, ""));

const Env = z.object({
  HOST: z.string().default("0.0.0.0"),
  PORT: whole(8787),
  PUBLIC_URL: url.optional(),
  ALLOWED_ORIGINS: z.string().default(""),
  TRUST_PROXY: whole(0),

  DATABASE_URL: z.string().optional(),
  SQLITE_PATH: z.string().default("data/provider.sqlite"),

  STELLAR_NETWORK: z.enum(["testnet", "mainnet"]).default("testnet"),
  STELLAR_RPC_URL: url.optional(),
  JAR_CONTRACT: contract,
  /** Keeps tabs for small purchases. Without it this provider offers none. */
  TAB_CONTRACT: contract.optional(),
  /** Contracts that kept our tabs before. Nothing new is bought there, but what is open gets closed in time. */
  TAB_EARLIER: z.string().regex(/^(C[A-Z2-7]{55}(,\s*|$))*$/).default(""),
  TAB_MIN_STROOPS: whole(5_000_000),
  TAB_MAX_STROOPS: whole(250_000_000),
  TOKEN_CONTRACT: contract.optional(),
  PROVIDER_SECRET: z.string().regex(/^S[A-Z2-7]{55}$/, "must be a Stellar secret key"),
  MIN_XLM: whole(5),
  /** What this provider stands to lose. A tenth of each payment is tied to its promise, so this limits what is open at once. */
  BOND_STROOPS: whole(250_000_000),

  LIGHTNING: z.enum(["mainnet", "mutinynet", "signet", "testnet", "regtest"]).default("mutinynet"),
  /** "node" pays from an own Lightning node. "ecash" pays from a purse at a Cashu mint and needs nothing else, but it cannot receive. */
  LIGHTNING_WALLET: z.enum(["node", "ecash"]).default("node"),
  ECASH_MINT_URL: url.optional(),
  LN_URL: url.default("http://127.0.0.1:9740"),
  LN_TOKEN: z.string().min(16, "must have at least 16 characters").optional(),
  LN_BLOCK_SECONDS: whole(0),
  LN_MAX_BLOCKS: whole(0),
  LN_BIN: z.string().optional(),

  FEE_BPS: whole(100).pipe(z.number().max(250)),
  MIN_STROOPS: whole(5_000_000),
  MAX_STROOPS: whole(250_000_000),
  /** All promised payments together that are not settled yet. */
  MAX_OPEN_STROOPS: whole(2_500_000_000),
  QUOTE_SECONDS: whole(60),
  ACCEPT_SECONDS: whole(120),
  /** 0 means what the Lightning network in use needs. */
  REFUND_SECONDS: whole(0),

  /** After the dollars are in the jar, the receiver has this long to take them. */
  RECEIVE_WINDOW_SECONDS: whole(300),
  RECEIVE_INVOICE_SECONDS: whole(600),
  RECEIVE_FINAL_BLOCKS: whole(0),

  /** The account that pays small invoices for visitors. Without it nobody is paid for. */
  HOUSE_SECRET: z.string().regex(/^S[A-Z2-7]{55}$/, "must be a Stellar secret key").optional(),
  HOUSE_MAX_SATS: whole(100),
  HOUSE_PER_DAY: whole(30),

  SHOP_MINT_URL: url.default("https://cashu.mutinynet.com"),
  /** A second wallet for the demo shop, and the first one for its small things. Only for the test network Mutinynet. */
  SHOP_ADDRESS: z.string().max(200).default("refund@lnurl.mutinynet.com"),
  SHOP_LN_URL: url.optional(),
  SHOP_LN_TOKEN: z.string().optional(),
  SHOP_NOTE: z.string().max(100).default("Demo shop"),
  /** The largest receive code the demo customer pays. 0 turns it off. It never runs on mainnet. */
  DEMO_MAX_STROOPS: whole(20_000_000),
});

export type Config = ReturnType<typeof readConfig>;

/** The last moment to start a Lightning payment leaves room for its longest life, half as much again and an hour. */
export const roomFor = (maxBlocks: number, blockSeconds: number): number =>
  Math.ceil(maxBlocks * blockSeconds * 1.5) + 3600;

function check(good: boolean, message: string): void {
  if (!good) throw new Error(`Wrong settings. ${message}`);
}

export function readConfig(env: Record<string, string | undefined>) {
  // An empty line in a .env file means "not set".
  const filled = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ""));
  const parsed = Env.safeParse(filled);
  if (!parsed.success) {
    // Names and reasons only. The values may be secrets.
    const list = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new Error(`Wrong settings. ${list.join("; ")}`);
  }
  const e = parsed.data;
  const stellar = e.STELLAR_NETWORK;
  const line = LIGHTNING[e.LIGHTNING];
  const rpcUrl = e.STELLAR_RPC_URL ?? (stellar === "testnet" ? TESTNET_RPC : undefined);
  if (rpcUrl === undefined) throw new Error("Wrong settings. STELLAR_RPC_URL is needed on mainnet");
  const blockSeconds = e.LN_BLOCK_SECONDS || line.blockSeconds;
  const maxBlocks = e.LN_MAX_BLOCKS || line.maxBlocks;
  const paymentRoom = roomFor(maxBlocks, blockSeconds);
  const finalBlocks = e.RECEIVE_FINAL_BLOCKS || line.finalBlocks;
  // The mint's node decides how long a payment from ecash may be open, and the usual limit there is 2,016 blocks.
  const refundSeconds = e.REFUND_SECONDS || (e.LIGHTNING_WALLET === "ecash" ? Math.min(172_800, Math.max(line.refundSeconds, roomFor(2016, blockSeconds))) : line.refundSeconds);

  // Real dollars for worthless test bitcoin, or the reverse, would cheat one side.
  check((stellar === "mainnet") === (e.LIGHTNING === "mainnet"), "STELLAR_NETWORK and LIGHTNING must both be mainnet or both be test networks");
  check(paymentRoom < refundSeconds, "REFUND_SECONDS is too short for LN_MAX_BLOCKS");
  check(refundSeconds <= 7 * 86_400, "REFUND_SECONDS cannot be more than seven days");
  check(e.ACCEPT_SECONDS >= 60 && e.ACCEPT_SECONDS <= 3600, "ACCEPT_SECONDS must be between 60 and 3600");
  check(e.MIN_STROOPS > 0 && e.MIN_STROOPS <= e.MAX_STROOPS, "MIN_STROOPS must be above zero and below MAX_STROOPS");
  check(e.RECEIVE_WINDOW_SECONDS >= 60 && e.RECEIVE_WINDOW_SECONDS <= 1800, "RECEIVE_WINDOW_SECONDS must be between 60 and 1800");
  check(e.RECEIVE_INVOICE_SECONDS >= 120 && e.RECEIVE_INVOICE_SECONDS <= 3600, "RECEIVE_INVOICE_SECONDS must be between 120 and 3600");
  // Half the blocks, in case they come fast, must still cover the receiver's time and ten minutes more.
  check((finalBlocks * blockSeconds) / 2 >= e.RECEIVE_WINDOW_SECONDS + 600, "RECEIVE_FINAL_BLOCKS is too short for RECEIVE_WINDOW_SECONDS");
  check(e.MAX_OPEN_STROOPS >= e.MAX_STROOPS, "MAX_OPEN_STROOPS must be at least MAX_STROOPS");
  check(stellar === "testnet" || (e.PUBLIC_URL ?? "").startsWith("https://"), "PUBLIC_URL must be the https address that wallets can reach");
  check(e.TAB_MIN_STROOPS > 0 && e.TAB_MIN_STROOPS <= e.TAB_MAX_STROOPS, "TAB_MIN_STROOPS must be above zero and below TAB_MAX_STROOPS");
  // After a tab is closed, the contract keeps a payment that is still on its way for two days.
  check(e.TAB_CONTRACT === undefined || paymentRoom < 172_800, "LN_MAX_BLOCKS is too long for tabs, which keep a payment for two days");
  check(BigInt(e.BOND_STROOPS) >= LEAST_BOND + BigInt(e.MAX_STROOPS) / 10n, "BOND_STROOPS must be at least a tenth of MAX_STROOPS and one dollar more");
  const ecash = e.LIGHTNING_WALLET === "ecash" ? (e.ECASH_MINT_URL ?? null) : null;
  check(e.LIGHTNING_WALLET === "node" || ecash !== null, "LIGHTNING_WALLET=ecash needs ECASH_MINT_URL");
  // The mint sets a part aside for the way. What it keeps of it has to be paid for by the fee.
  const wayBps = ecash === null ? 50 : RESERVE.percent * 100;
  check(ecash === null || e.FEE_BPS >= wayBps, `FEE_BPS must be at least ${String(wayBps)} with ecash, because the mint may keep that much for the way`);
  check(ecash !== null || e.LN_TOKEN !== undefined, "LN_TOKEN is needed for an own Lightning node");
  check(e.HOUSE_SECRET === undefined || e.HOUSE_SECRET !== e.PROVIDER_SECRET, "HOUSE_SECRET must be another account than PROVIDER_SECRET");
  check(e.HOUSE_MAX_SATS > 0 && e.HOUSE_MAX_SATS <= 5000, "HOUSE_MAX_SATS must be between 1 and 5000");
  // At ten thousand dollars for a bitcoin, a satoshi is a hundredth of a cent. Below that the house would refuse everybody.
  check(e.HOUSE_SECRET === undefined || e.MIN_STROOPS <= e.HOUSE_MAX_SATS * 1000, "MIN_STROOPS is more than HOUSE_MAX_SATS is worth, so the house could pay nobody");
  check(e.SHOP_LN_URL === undefined || e.SHOP_LN_TOKEN !== undefined, "SHOP_LN_URL needs SHOP_LN_TOKEN");

  return {
    host: e.HOST,
    port: e.PORT,
    publicUrl: e.PUBLIC_URL ?? `http://localhost:${e.PORT}`,
    origins: e.ALLOWED_ORIGINS.split(",").map((o) => o.trim().replace(/\/+$/, "")).filter(Boolean),
    trustProxy: e.TRUST_PROXY,
    databaseUrl: e.DATABASE_URL,
    sqlitePath: e.SQLITE_PATH,
    stellar: {
      network: stellar,
      passphrase: PASSPHRASE[stellar],
      rpcUrl,
      contract: e.JAR_CONTRACT,
      tab: e.TAB_CONTRACT ?? null,
      token: e.TOKEN_CONTRACT ?? new Asset("USDC", USDC[stellar]).contractId(PASSPHRASE[stellar]),
      key: Keypair.fromSecret(e.PROVIDER_SECRET),
      minXlm: e.MIN_XLM,
      bondStroops: e.BOND_STROOPS,
    },
    lightning: {
      name: e.LIGHTNING,
      invoiceNetwork: line.invoice,
      nodeNetwork: line.node,
      /** Set when there is no own node, and shops are paid from ecash. */
      ecash,
      /** The most that the way to the shop may cost, in hundredths of a percent. */
      wayBps,
      url: e.LN_URL,
      token: e.LN_TOKEN ?? "",
      maxBlocks,
      paymentRoom,
      blockSeconds,
      binary: e.LN_BIN,
    },
    receive: {
      windowSeconds: e.RECEIVE_WINDOW_SECONDS,
      invoiceSeconds: e.RECEIVE_INVOICE_SECONDS,
      finalBlocks,
    },
    limits: {
      minStroops: e.MIN_STROOPS,
      maxStroops: e.MAX_STROOPS,
      maxOpenStroops: e.MAX_OPEN_STROOPS,
      feeBps: e.FEE_BPS,
      quoteSeconds: e.QUOTE_SECONDS,
      acceptSeconds: e.ACCEPT_SECONDS,
      refundSeconds,
    },
    tab: e.TAB_CONTRACT === undefined ? null : { contract: e.TAB_CONTRACT, earlier: e.TAB_EARLIER.split(",").map((c) => c.trim()).filter((c) => c !== "" && c !== e.TAB_CONTRACT), minStroops: e.TAB_MIN_STROOPS, maxStroops: e.TAB_MAX_STROOPS },
    house: e.HOUSE_SECRET === undefined ? null : { key: Keypair.fromSecret(e.HOUSE_SECRET), maxSats: e.HOUSE_MAX_SATS, perDay: e.HOUSE_PER_DAY, acceptSeconds: e.ACCEPT_SECONDS },
    shop: { mintUrl: e.SHOP_MINT_URL, address: e.LIGHTNING === "mutinynet" ? e.SHOP_ADDRESS : null, nodeUrl: e.SHOP_LN_URL, nodeToken: e.SHOP_LN_TOKEN, note: e.SHOP_NOTE },
    demo: stellar === "testnet" && ecash === null && e.SHOP_LN_URL === undefined && e.DEMO_MAX_STROOPS > 0 ? { maxStroops: e.DEMO_MAX_STROOPS, maxPerHour: 30 } : null,
  };
}
