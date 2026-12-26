import { expect, test } from "vitest";
import { authorization, readChallenge } from "../src/index.ts";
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
