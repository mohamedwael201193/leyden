// Checks every claim in docs/evidence.json against the public networks. It never asks our provider, signs
// nothing and spends nothing. Run it with `pnpm verify` from the root of the repository.
import { decodeInvoice, Jar } from "@leyden/pay";
import { Networks, scValToNative, xdr } from "@stellar/stellar-sdk";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { USDC } from "./testnet.ts";

const Evidence = z.object({
  horizon: z.url(),
  rpc: z.url(),
  contract: z.string(),
  release: z.url(),
  payments: z.array(
    z.object({
      what: z.string(),
      ends: z.enum(["paid", "returned"]),
      /** What moved, in USDC with its seven decimals. */
      usdc: z.string().regex(/^\d+\.\d{7}$/),
      steps: z.array(z.tuple([z.enum(["lock", "accept", "claim", "refund"]), z.string().regex(/^[0-9a-f]{64}$/)])),
      lightning: z.url().optional(),
    }),
  ),
});
const Operations = z.object({
  _embedded: z.object({
    records: z.array(
      z.object({
        transaction_successful: z.boolean(),
        created_at: z.string(),
        parameters: z.array(z.object({ value: z.string() })),
        asset_balance_changes: z
          .array(z.object({ asset_code: z.string().optional(), asset_issuer: z.string().optional(), from: z.string(), to: z.string(), amount: z.string() }))
          .nullish(),
      }),
    ),
  }),
});
/** What a Lightning address (LUD-21) or a Cashu mint says about an invoice. */
const Settled = z.object({ settled: z.boolean().optional(), state: z.string().optional(), pr: z.string().optional(), request: z.string().optional(), payment_preimage: z.string().nullish() });

const evidence = Evidence.parse(JSON.parse(readFileSync(new URL("../../../docs/evidence.json", import.meta.url), "utf8")));
type Payment = (typeof evidence.payments)[number];
const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const hex = (value: unknown): string => Buffer.from(value as Uint8Array).toString("hex");
const short = (text: string): string => `${text.slice(0, 8)}…`;
let good = 0;
let wrong = 0;

function check(fine: boolean, text: string): void {
  if (fine) good++;
  else wrong++;
  console.log(`  ${fine ? "ok   " : "WRONG"} ${text}`);
}

async function get(url: string): Promise<Response> {
  const answer = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!answer.ok) throw new Error(`${new URL(url).host} answered ${String(answer.status)}`);
  return answer;
}

/** One call to the jar as the ledger recorded it. */
async function readCall(tx: string) {
  const answer = await get(`${evidence.horizon}/transactions/${tx}/operations`);
  const op = Operations.parse(await answer.json())._embedded.records[0];
  if (!op) throw new Error(`the ledger has no operation in ${short(tx)}`);
  const [contract, name, ...args] = op.parameters.map((p) => scValToNative(xdr.ScVal.fromXdr(p.value, "base64")) as unknown);
  return { ok: op.transaction_successful, at: Date.parse(op.created_at) / 1000, contract, name, args, moved: op.asset_balance_changes?.[0] };
}

async function checkPayment(p: Payment): Promise<void> {
  const jar = evidence.contract;
  const calls = await Promise.all(p.steps.map(async ([wanted, tx]) => ({ wanted, tx, ...(await readCall(tx)) })));
  const said = p.lightning === undefined ? null : Settled.parse(await (await get(p.lightning)).json());
  console.log(`\n${p.what}`);
  const lock = calls[0];
  if (!lock) throw new Error("there is no lock");
  const [payer, payee, , stroops, rawHash, acceptBy] = lock.args as [string, string, string, bigint, Uint8Array, bigint];
  const hash = hex(rawHash);
  check(stroops === BigInt(p.usdc.replace(".", "")), `amount ${p.usdc} USDC is what the contract was asked to lock`);
  for (const c of calls) {
    const here = c.ok && c.contract === jar && c.name === c.wanted;
    const dollars = c.moved ? `$${Number(c.moved.amount).toFixed(2)}` : "nothing";
    const usdc = c.moved?.asset_code === "USDC" && c.moved.asset_issuer === USDC.getIssuer();
    const went = (from: string, to: string): boolean => usdc && c.moved?.from === from && c.moved.to === to && c.moved.amount === p.usdc;
    if (c.wanted === "lock") {
      check(here && went(payer, jar), `lock   ${short(c.tx)} put ${dollars} in the jar under the hash ${short(hash)}`);
    } else if (c.wanted === "accept") {
      check(here && hex(c.args[0]) === hash, `accept ${short(c.tx)} promised to pay this hash`);
    } else if (c.wanted === "claim") {
      const fits = sha256(c.args[0] as Uint8Array) === hash;
      check(here && fits && went(jar, payee), `claim  ${short(c.tx)} showed a secret with exactly that SHA-256, and ${dollars} went to the payee`);
    } else {
      check(here && hex(c.args[0]) === hash && went(jar, payer), `refund ${short(c.tx)} sent ${dollars} back to the payer`);
      check(c.at >= Number(acceptBy), `refund came ${String(Math.round(c.at - Number(acceptBy)))} s after the deadline, and never before it`);
    }
  }
  const last = calls.at(-1);
  if (p.ends === "paid" && last) check(last.at > lock.at && last.at - lock.at < 60, `from the lock to the claim: ${String(last.at - lock.at)} s on the ledger's clock`);
  if (said && p.lightning !== undefined) {
    const paid = said.settled === true || said.state === "PAID" || said.state === "ISSUED";
    const same = decodeInvoice(said.pr ?? said.request ?? "").hash === hash;
    check(paid && same, `${new URL(p.lightning).host} says that the invoice with this hash was paid over Lightning`);
    const receipt = said.payment_preimage;
    if (receipt) {
      const claim = calls.find((c) => c.name === "claim");
      check(claim !== undefined && receipt === hex(claim.args[0]), `the payer's receipt there is the same secret that opened the jar on Stellar`);
    }
  }
}

console.log("The contract");
const jar = new Jar({ rpcUrl: evidence.rpc, networkPassphrase: Networks.TESTNET, contract: evidence.contract, token: USDC.contractId(Networks.TESTNET) });
const [onChain, released] = await Promise.all([
  jar.server.getContractWasmByContractId(evidence.contract),
  get(evidence.release).then(async (r) => new Uint8Array(await r.arrayBuffer())),
]);
check(sha256(onChain) === sha256(released), `the code on Stellar is, byte for byte, the file that GitHub built from this source (${short(sha256(onChain))})`);

for (const p of evidence.payments) {
  try {
    await checkPayment(p);
  } catch (e) {
    console.log(`\n${p.what}`);
    check(false, `could not be checked: ${e instanceof Error ? e.message : String(e)}`);
  }
}
console.log(`\n${String(good)} checks passed, ${String(wrong)} failed`);
process.exitCode = wrong > 0 ? 1 : 0;
