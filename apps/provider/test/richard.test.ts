// The one-cent shop: nothing without a payment, and the two ways to prove one.
import { authorization, fromToken, readChallenge } from "@leyden/pay";
import { beforeEach, expect, test } from "vitest";
import { sqlite } from "../src/databases.ts";
import { LINES, Richard, SATS } from "../src/richard.ts";
import type { Answer } from "../src/richard.ts";
import { FakeClock, sha } from "./fakes.ts";
import { writeInvoice } from "./invoice.ts";

let clock: FakeClock;
let shop: Richard;
let secrets: string[];
beforeEach(async () => {
  // The real one, because the reader of a demand looks at the time.
  clock = new FakeClock();
  clock.ms = Date.now();
  secrets = [];
  const bill = (sats: number, note: string) => {
    const secret = (secrets.length + 1).toString(16).padStart(64, "0");
    secrets.push(secret);
    return Promise.resolve({ invoice: writeInvoice({ createdAt: clock.seconds(), hash: sha(secret), msat: BigInt(sats) * 1000n, note }), check: "", wallet: "" });
  };
  shop = await Richard.open({ bill }, sqlite(":memory:"), "shop.example", "S-the-key-of-the-provider", clock);
});
const asks = (a: Answer): string[] => (a.paid ? [] : a.ask);
const read = (header: string | undefined) => {
  const c = readChallenge(header ?? null, clock.seconds());
  if (!c) throw new Error("cannot be read");
  return c;
};

test("a line costs twenty satoshis, asked for in two ways with the same invoice", async () => {
  const [l402, mpp] = asks(await shop.line(1, undefined)).map(read);
  expect([l402?.scheme, mpp?.scheme]).toEqual(["L402", "Payment"]);
  expect(l402?.invoice).toMatchObject({ msat: BigInt(SATS) * 1000n, description: "Poor Richard, line 1", hash: mpp?.invoice.hash });
});

test("L402: whoever has paid can come back until the ticket runs out", async () => {
  const c = read(asks(await shop.line(3, undefined))[0]);
  const proof = authorization(c, secrets[0] ?? "");
  expect(await shop.line(3, proof)).toEqual({ paid: true, receipt: null, body: { line: 3, of: LINES.length, text: LINES[2], from: expect.stringContaining("Franklin") as string } });
  expect((await shop.line(3, proof)).paid).toBe(true);
  // It is a ticket for this line only, and the wrong secret is no payment.
  expect((await shop.line(4, proof)).paid).toBe(false);
  expect((await shop.line(3, authorization(c, "ab".repeat(32)))).paid).toBe(false);
  // A ticket that somebody has written for himself, with a secret of his own.
  const [text = "", seal = ""] = c.token.split(".");
  const forged = Buffer.from(JSON.stringify({ ...(fromToken(text) as object), hash: sha("ab".repeat(32)) })).toString("base64url");
  expect((await shop.line(3, `L402 ${forged}.${seal}:${"ab".repeat(32)}`)).paid).toBe(false);
  await clock.sleep(3_601_000);
  expect((await shop.line(3, proof)).paid).toBe(false);
});

test("MPP: the proof is good once, and comes with a receipt that shows no secret", async () => {
  const c = read(asks(await shop.line(5, undefined))[1]);
  const proof = authorization(c, secrets[0] ?? "");
  const both = await Promise.all([shop.line(5, proof), shop.line(5, proof)]);
  expect(both.filter((a) => a.paid)).toHaveLength(1);
  const receipt = both.find((a) => a.paid);
  expect(fromToken(receipt?.paid ? (receipt.receipt ?? "") : "")).toMatchObject({ method: "lightning", status: "success", reference: c.invoice.hash });
  const second = read(asks(await shop.line(6, undefined))[1]);
  expect((await shop.line(7, authorization(second, secrets.at(-2) ?? ""))).paid).toBe(false);
  // The same ticket, and a question that is not ours.
  const other = JSON.parse(second.token) as { request: string };
  const cheap = Buffer.from(Buffer.from(other.request, "base64url").toString().replace(`"amount":"${String(SATS)}"`, '"amount":"1"')).toString("base64url");
  expect((await shop.line(6, authorization({ ...second, token: JSON.stringify({ ...other, request: cheap }) }, secrets.at(-2) ?? ""))).paid).toBe(false);
});

test("nonsense is asked to pay, and there are no other lines", async () => {
  for (const a of ["", "Bearer x", "L402 x", "L402 a.b:c", "Payment !!", "Payment e30", `L402 ${"a".repeat(9000)}:b`]) expect((await shop.line(1, a)).paid).toBe(false);
  for (const n of [0, LINES.length + 1, 1.5, NaN]) await expect(shop.line(n, undefined)).rejects.toThrow(/lines/);
});
