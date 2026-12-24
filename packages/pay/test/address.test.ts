import { bech32 } from "@scure/base";
import { expect, test } from "vitest";
import { addressSaysPaid, CodeError, dollarsToMsat, invoiceFrom, openAddress, readCode } from "../src/index.ts";

// Recorded from a public address on the Mutinynet test network on 24 December 2026.
const METADATA = '[["text/identifier","refund@lnurl.mutinynet.com"],["text/plain","Sats for refund"]]';
const INVOICE =
  "lntbs50u1p4j6v8gpp5lyr2tt563u362w9ln9enuf9urnpnjcem2ca8glt4eezsgn60gaeshp50ehzrzt69ed4ezkgwjretuaa9ju5yyvvl0q8xshprp04jg4mnk2scqzzsxqyz5vqsp5q8l6xgr8p9v4gz7f0l8pwuat34k0395rkzr6mnse2gry3mwjt3ps9qxpqysgq2t2zntyp67zazkt33nkywwqzld6mz8h3p055vxxtjtva2fchhdz4z0zuy37m2zf2ejzrahq6h5u24jplu339qn6sasy6uldxc09ds7sq4e2c55";
const CALLBACK = "https://lnurl.mutinynet.com/get-invoice/7e6e";
const TARGET = { tag: "payRequest", callback: CALLBACK, minSendable: 1000, maxSendable: 11_000_000_000, metadata: METADATA };

const answers =
  (pages: Record<string, unknown>) =>
  (url: string): Promise<Response> =>
    url in pages ? Promise.resolve(Response.json(pages[url])) : Promise.reject(new TypeError("fetch failed"));
const lnurl = (url: string): string => bech32.encode("lnurl", bech32.toWords(new TextEncoder().encode(url)), false);
const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return e instanceof CodeError ? e.code : String(e);
  }
  return "fine";
};
const address = readCode("refund@lnurl.mutinynet.com") as Extract<ReturnType<typeof readCode>, { kind: "address" }>;

test("every shape a shop may show is recognised", () => {
  const wellKnown = "https://lnurl.mutinynet.com/.well-known/lnurlp/refund";
  expect(address).toEqual({ kind: "address", name: "refund@lnurl.mutinynet.com", url: wellKnown });
  expect(readCode(" lightning:Refund@LNURL.mutinynet.com ")).toEqual(address);
  expect(readCode(lnurl(wellKnown))).toMatchObject({ kind: "address", name: "lnurl.mutinynet.com", url: wellKnown });
  expect(readCode(`LIGHTNING:${lnurl(wellKnown).toUpperCase()}`)).toMatchObject({ url: wellKnown });
  expect(readCode(`https://shop.example/table?lightning=${lnurl(wellKnown)}`)).toMatchObject({ url: wellKnown });
  expect(readCode("lnurlp://lnurl.mutinynet.com/.well-known/lnurlp/refund")).toMatchObject({ url: wellKnown });
  expect(readCode(INVOICE)).toEqual({ kind: "invoice", text: INVOICE });
  expect(readCode(`bitcoin:tb1qxyz?amount=0.1&lightning=${INVOICE}`)).toEqual({ kind: "invoice", text: INVOICE });
});

test("codes it cannot pay are refused with the real reason", () => {
  expect(code(() => readCode(" "))).toBe("empty");
  expect(code(() => readCode("hello"))).toBe("unknown");
  expect(code(() => readCode("lno1qgsqvgnwgcg35z6ee2h3yczraddm72xrfua9uve2rlrm9deu7xyfzr"))).toBe("offer");
  expect(code(() => readCode("bitcoin:tb1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"))).toBe("chain_only");
  expect(code(() => readCode(`${lnurl("https://a.example/x").slice(0, -1)}b`))).toBe("bad_address");
});

test("a code cannot point the browser at a private machine or a plain http page", () => {
  for (const url of ["http://shop.example/a", "https://localhost/a", "https://127.0.0.1/a", "https://192.168.1.1/a", "https://shop.example:8443/a", "https://a:b@shop.example/a", "https://[::1]/a"]) {
    expect(code(() => readCode(lnurl(url))), url).toBe("bad_address");
  }
  expect(code(() => readCode("me@localhost"))).toBe("bad_address");
  expect(code(() => readCode("me@10.0.0.1"))).toBe("bad_address");
});

test("a recorded address gives an invoice for exactly the amount asked for", async () => {
  const verify = "https://lnurl.mutinynet.com/verify/7e6e/f906";
  const get = answers({ [address.url]: TARGET, [`${CALLBACK}?amount=5000000`]: { pr: INVOICE, routes: [], verify } });
  const target = await openAddress(address, get);
  expect(target).toMatchObject({ text: "Sats for refund", minMsat: 1000n, maxMsat: 11_000_000_000n });
  const got = await invoiceFrom(target, 5_000_000n, get);
  expect(got).toMatchObject({ verify, invoice: { msat: 5_000_000n, network: "signet" } });
});

test("a wrong amount, foreign metadata and unsafe callbacks are caught", async () => {
  const open = (over: object, amount = 5_000_000n): Promise<unknown> => {
    const get = answers({ [address.url]: { ...TARGET, ...over }, [`${CALLBACK}?amount=${amount.toString()}`]: { pr: INVOICE } });
    return openAddress(address, get).then((t) => invoiceFrom(t, amount, get));
  };
  await expect(open({}, 6_000_000n)).rejects.toMatchObject({ code: "bad_invoice" });
  await expect(open({ metadata: '[["text/plain","Another shop"]]' })).rejects.toMatchObject({ code: "bad_invoice" });
  await expect(open({ callback: "http://lnurl.mutinynet.com/x" })).rejects.toMatchObject({ code: "bad_address" });
  await expect(open({ tag: "withdrawRequest" })).rejects.toMatchObject({ code: "not_for_paying" });
  await expect(open({ minSendable: 9_000_000 })).rejects.toMatchObject({ code: "amount" });
  await expect(open({ metadata: "no json" })).rejects.toMatchObject({ code: "no_answer" });
});

test("a refusal is passed on in the owner's words, and silence is called silence", async () => {
  await expect(openAddress(address, answers({ [address.url]: { status: "ERROR", reason: "Closed today" } }))).rejects.toThrow("refund@lnurl.mutinynet.com says: Closed today");
  await expect(openAddress(address, answers({}))).rejects.toMatchObject({ code: "no_answer" });
});

test("the receiver's own service confirms this invoice and no other", async () => {
  const verify = "https://lnurl.mutinynet.com/verify/1/2";
  expect(await addressSaysPaid(verify, INVOICE, answers({ [verify]: { status: "OK", settled: true, preimage: null, pr: INVOICE } }))).toBe(true);
  expect(await addressSaysPaid(verify, INVOICE, answers({ [verify]: { status: "OK", settled: false, preimage: null, pr: INVOICE } }))).toBe(false);
  await expect(addressSaysPaid(verify, "lntbs1other", answers({ [verify]: { settled: true, pr: INVOICE } }))).rejects.toMatchObject({ code: "bad_invoice" });
});

test("dollars become whole sats at the market price", () => {
  expect(dollarsToMsat("10000000", 50_000)).toBe(2_000_000n);
  expect(() => dollarsToMsat("1", 50_000)).toThrow("too small");
});
