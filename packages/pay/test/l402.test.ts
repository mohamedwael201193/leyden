import { expect, test } from "vitest";
import { authorization, readChallenge, toToken } from "../src/index.ts";
import { writeInvoice } from "../../../apps/provider/test/invoice.ts";

const hash = "ab".repeat(32);
const bill = writeInvoice({ createdAt: 1_798_000_000, hash, msat: 50_000n });
const token = "AgEEbHNhdAJCAAD+/w==";

test("every way in which services write their demand is read", () => {
  for (const header of [
    `L402 macaroon="${token}", invoice="${bill}"`,
    `L402 token="${token}", invoice="${bill}"`,
    `L402 version="0", token="${token}", invoice="${bill}"`,
    `L402 invoice=${bill}, macaroon=${token}`,
    `Payment id="7", request="x", L402 macaroon="${token}", invoice="${bill}"`,
  ]) {
    expect(readChallenge(header)).toMatchObject({ token, scheme: "L402", invoice: { hash } });
  }
  const old = readChallenge(`LSAT macaroon="${token}", invoice="${bill}"`);
  expect(old && authorization(old, "cd".repeat(32))).toBe(`LSAT ${token}:${"cd".repeat(32)}`);
});

test("whatever is no such demand is none", () => {
  for (const header of [
    null, "", "Bearer realm=x", `L402 macaroon="${token}"`, `L402 invoice="${bill}"`, `L402 macaroon="${token}", invoice="lnbc1nonsense"`,
    // A token that would write a header of its own.
    `L402 macaroon="a\r\nx-evil: 1", invoice="${bill}"`,
  ]) {
    expect(readChallenge(header)).toBeNull();
  }
});

const mpp = (change: { request?: object; params?: string } = {}): string => {
  const request = toToken({ amount: "50", currency: "sat", methodDetails: { invoice: bill, network: "signet", paymentHash: hash }, ...change.request });
  return `Payment id="kM9x", realm="api.example.com", method="lightning", intent="charge", request="${request}"${change.params ?? ""}`;
};

test("a demand of the Machine Payments Protocol is read, and the proof repeats the whole question", () => {
  const soon = new Date(Date.now() + 60_000).toISOString();
  const seen = readChallenge(mpp({ params: `, expires="${soon}"` }));
  expect(seen).toMatchObject({ scheme: "Payment", once: true, invoice: { hash } });
  const [scheme, proof = ""] = (seen ? authorization(seen, "cd".repeat(32)) : "").split(" ");
  expect(scheme).toBe("Payment");
  // By hand: base64 for web addresses, no "=" at the end, and every name in the order of the alphabet.
  expect(proof).toMatch(/^[\w-]+$/);
  const text = Buffer.from(proof, "base64url").toString();
  expect(text).toMatch(/^\{"challenge":\{"expires":"[^"]+","id":"kM9x","intent":"charge","method":"lightning","realm":"api\.example\.com","request":"[\w-]+"\},"payload":\{"preimage":"(cd){32}"\}\}$/);
});

test("with both ways in one header, the proof that lasts is chosen", () => {
  expect(readChallenge(`${mpp()}, L402 macaroon="${token}", invoice="${bill}"`)?.scheme).toBe("L402");
  expect(readChallenge(`Payment id="1", realm="x", method="tempo", intent="charge", request="e30", ${mpp()}`)?.scheme).toBe("Payment");
});

test("a demand that says something else than its own invoice is none", () => {
  for (const bad of [
    mpp({ request: { amount: "49" } }),
    mpp({ request: { currency: "usd" } }),
    mpp({ request: { methodDetails: { invoice: bill, paymentHash: "00".repeat(32) } } }),
    mpp({ request: { methodDetails: { invoice: "lnbc1nonsense" } } }),
    mpp({ request: { methodDetails: undefined } }),
    mpp({ params: ', expires="2020-01-01T00:00:00Z"' }),
    mpp({ params: ', expires="tomorrow"' }),
    mpp().replace('method="lightning"', 'method="stellar"'),
    mpp().replace('intent="charge"', 'intent="session"'),
    'Payment id="1", realm="x", method="lightning", intent="charge", request="!!"',
  ]) {
    expect(readChallenge(bad)).toBeNull();
  }
});
