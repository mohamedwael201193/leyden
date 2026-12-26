import { expect, test } from "vitest";
import { decodeInvoice, InvoiceError, OLD_BILL_SECONDS, oldBill } from "../src/index.ts";
import { BAD, GOOD } from "./vectors.ts";

const PAYEE = "03e7156ae33b0a208d0744199163177e909e80176e55d97a2f221ede0f934dd9ad";
const HASH = "0001020304050607080900010203040506070809000102030405060708090102";
const LIST_HASH = "3925b6f67e2c340036ed12093dd44e0368df1b6ea26c53dbe4811f58fd5db8c1";

function codeOf(text: string): string {
  try {
    decodeInvoice(text);
  } catch (e) {
    if (e instanceof InvoiceError) return e.code;
    throw e;
  }
  return "read without an error";
}

test("every valid vector gives the shop's key and hash", () => {
  for (const [name, text] of Object.entries(GOOD)) {
    // These two carry another hash and a signature that belongs to another key.
    if (name === "pico" || name === "highS") continue;
    expect(decodeInvoice(text), name).toMatchObject({ hash: HASH, payee: PAYEE });
  }
});

test("a high-S signature is fine when the key is recovered", () => {
  expect(decodeInvoice(GOOD.highS)).toMatchObject({ hash: HASH, msat: null });
});

test("an open amount, the default expiry and the description", () => {
  expect(decodeInvoice(GOOD.donation)).toMatchObject({
    network: "mainnet",
    msat: null,
    description: "Please consider supporting this project",
    createdAt: 1496314658,
    expiresAt: 1496314658 + 3600,
    minFinalBlocks: 18,
  });
});

test("amounts in every unit of the vectors", () => {
  expect(decodeInvoice(GOOD.coffee)).toMatchObject({ msat: 250_000_000n, expiresAt: 1496314658 + 60 });
  expect(decodeInvoice(GOOD.hashed)).toMatchObject({
    msat: 2_000_000_000n,
    description: null,
    descriptionHash: LIST_HASH,
  });
  expect(decodeInvoice(GOOD.pico)).toMatchObject({ msat: 967_878_534n, expiresAt: 1572468703 + 604800, minFinalBlocks: 10 });
});

test("text outside of English", () => {
  expect(decodeInvoice(GOOD.nonsense).description).toBe("ナンセンス 1杯");
});

test("networks come from the prefix", () => {
  expect(decodeInvoice(GOOD.testnet).network).toBe("testnet");
  // A real invoice from a wallet on Mutinynet.
  const mutiny =
    "lntbs1u1p4jejagpp54wg54fqggm2dt34cnsqsus22y4d46tpfmy3p5duy87qe3z6g5gesdqc23mk7grxd3shggrhdp5hgetncqzzsxqyz5vqsp52f9gunz5ff0h64vxg2yumvjmsp0jafjlp66arze05wtrztmfpaxq9qxpqysgqrualme7juxm5tug5xcwfa3yz0pj5r8fu4qnrak8kck5hhcvztj2jnymwahlxpsu7270zejau2k6dryuy4r6skwst4kr6wy35dke7d8sq3k4z9e";
  expect(decodeInvoice(mutiny)).toMatchObject({ network: "signet", msat: 100_000n, description: "Two flat whites" });
});

test("the usual ways to copy an invoice", () => {
  const wanted = decodeInvoice(GOOD.beans);
  expect(decodeInvoice(GOOD.upperCase)).toEqual(wanted);
  expect(decodeInvoice(`lightning:${GOOD.beans}`)).toEqual(wanted);
  expect(decodeInvoice(`  LIGHTNING:${GOOD.upperCase}\n`)).toEqual(wanted);
});

test.each(BAD.map(([name, code, text]) => ({ name, code, text })))("refuses $name", ({ code, text }) => {
  expect(codeOf(text)).toBe(code);
});

test("refuses other text", () => {
  expect(codeOf("  ")).toBe("empty");
  expect(codeOf("lightning:")).toBe("empty");
  expect(codeOf("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4")).toBe("not_invoice");
  expect(codeOf("hello")).toBe("not_invoice");
  // One changed letter anywhere breaks the checksum.
  expect(codeOf(GOOD.coffee.replace("2500u", "2600u"))).toBe("wrong_checksum");
});

test("the age of an old bill is told in words", () => {
  const at = 1_798_000_000;
  const after = (seconds: number): string | null => oldBill({ createdAt: at }, at + seconds);
  expect(after(-30)).toBeNull();
  expect(after(OLD_BILL_SECONDS)).toBeNull();
  expect(after(OLD_BILL_SECONDS + 1)).toMatch(/^This bill is 10 minutes old\. If somebody has paid it already, a second payment can be lost\./);
  expect(after(7_199)).toContain("119 minutes");
  expect(after(7_200)).toContain("2 hours");
  expect(after(172_800)).toContain("2 days");
});
