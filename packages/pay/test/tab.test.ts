// What a tab's key signs, and how an account signs with two keys. The provider's tests buy with it.
import { Address, hash as sha256, Keypair, Networks, xdr } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import { checkLook, checkTabPrice, checkVoucher, lookWords, newTabSecret, NOTHING, quantumKey, signPermission, tabId, voucherWords, worth } from "../src/index.ts";
import type { Purchase, TabPlace } from "../src/index.ts";

const place: TabPlace = { networkPassphrase: Networks.TESTNET, contract: "CCC3LOBZF234XBURTT6AILI4N7EQNCLWRRJCQIRQLU6PHSCXMEPN6ZPK", id: "01".repeat(32) };
const hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");

test("the words of a voucher are the ones of the contract", () => {
  // Every number at its full length: spent 5, count 6, more 7. The contract's own test writes down the same ones.
  const words = hex(voucherWords(place, { spent: "5", count: 6, more: "7", hash: "02".repeat(32) }));
  const text = (s: string): string => Buffer.from(s).toString("hex");
  expect(words).toBe(
    [text("Leyden tab, voucher 1"), hex(sha256(new TextEncoder().encode(Networks.TESTNET))), text(place.contract), place.id, "5".padStart(32, "0"), "6".padStart(8, "0"), "7".padStart(32, "0"), "02".repeat(32)].join(""),
  );
});

test("a signature is good for its own words and for nothing else", () => {
  const secret = newTabSecret();
  const mine = { ...place, id: tabId(secret) };
  const sign = (w: Uint8Array): string => hex(Keypair.fromSecret(secret).sign(w));
  const v = { spent: "5", count: 6, more: "7", hash: NOTHING };
  const good = { ...v, signature: sign(voucherWords(mine, v)) };
  expect(checkVoucher(mine, good)).toBe(true);
  for (const change of [{ spent: "6" }, { count: 7 }, { more: "8" }, { hash: "01".repeat(32) }, { signature: "00".repeat(64) }]) expect(checkVoucher(mine, { ...good, ...change })).toBe(false);
  for (const change of [{ networkPassphrase: Networks.PUBLIC }, { contract: `C${"A".repeat(55)}` }, { id: place.id }]) expect(checkVoucher({ ...mine, ...change }, good)).toBe(false);
  // The ledger takes no key and no signature with an unusual point in it, and neither do we.
  const zero = `01${"00".repeat(31)}`;
  expect(checkVoucher({ ...mine, id: zero }, good)).toBe(false);
  expect(checkVoucher(mine, { ...good, signature: zero + good.signature.slice(64) })).toBe(false);
  expect(checkLook(mine, 9, sign(lookWords(mine, 9)))).toBe(true);
  expect(checkLook(mine, 10, sign(lookWords(mine, 9)))).toBe(false);
  expect(newTabSecret()).not.toBe(secret);
});

test("what a purchase adds up to", () => {
  const p: Purchase = { hash: NOTHING, state: "paid", voucher: { spent: "100", count: 2, more: "50", hash: NOTHING, signature: "" }, secret: null, error: null, routingFeeMsat: null, tookMs: null };
  expect([worth(null), worth(p), worth({ ...p, state: "failed" })]).toEqual([{ spent: 0n, count: 0 }, { spent: 150n, count: 3 }, { spent: 100n, count: 2 }]);
});

test("small purchases may cost three satoshis more than the market, larger ones two and a half percent", () => {
  const price = (sats: bigint, stroops: string): string | null => checkTabPrice({ hash: NOTHING, msat: sats * 1000n }, { hash: NOTHING, sats: Number(sats), stroops, usdPerBtc: "50000", expiresAt: 0 }, "50000");
  expect([price(1n, "20000"), price(20n, "115000"), price(10_000n, "51250000")]).toEqual([null, null, null]);
  expect([price(1n, "20001"), price(20n, "115001"), price(10_000n, "51250001")].every((s) => s?.includes("above the market"))).toBe(true);
  expect(checkTabPrice({ hash: NOTHING, msat: 1000n }, { hash: "01".repeat(32), sats: 1, stroops: "1", usdPerBtc: "1", expiresAt: 0 }, 1)).toMatch(/different invoice/);
});

test("an account signs with two keys, and the ledger finds them in order", async () => {
  const [account, first, checker] = ["CC72MEWFYJXWQIO6KEWVJXTQTYXHLL3BK4HCUQBLD5SQHOY2JHBHLSOV", "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F", "CDFLLI77YG36D4CI6KC2EAPD44REHAXWYEYRFUZG7RPPQXNXYN5RPF2D"];
  const call = new xdr.InvokeContractArgs({ contractAddress: new Address(account).toScAddress(), functionName: "x", args: [] });
  const entry = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({ address: new Address(account).toScAddress(), nonce: 1n, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid() })),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call), subInvocations: [] }),
  });
  const quantum = await quantumKey(checker, new Uint8Array(32).fill(7));
  expect(hex((await quantumKey(checker, new Uint8Array(32).fill(7))).name)).toBe(hex(quantum.name));
  const digests: string[] = [];
  const passkey = { signer: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("External"), new Address(first).toScVal(), xdr.ScVal.scvBytes(new Uint8Array(65))]), sign: (d: Uint8Array) => (digests.push(hex(d)), new Uint8Array(64)) };
  const seen = { signer: quantum.signer, sign: (d: Uint8Array) => (digests.push(hex(d)), quantum.sign(d)) };
  for (const [one, two] of [[passkey, seen], [seen, passkey]] as const) {
    const signed = xdr.SorobanAuthorizationEntry.fromXdr(await signPermission(entry.toXdr("base64"), { account, rule: 0, ...one, also: [two] }, Networks.TESTNET, 100), "base64");
    if (signed.credentials.type !== "sorobanCredentialsAddress") throw new Error("other credentials");
    const { signature } = signed.credentials.address;
    const signers = signature.type === "scvMap" ? signature.map?.[1]?.val : undefined;
    if (signers?.type !== "scvMap") throw new Error("no signers");
    const names = (signers.map ?? []).map((e) => e.key.toXdr("hex"));
    expect(names).toEqual([...names].sort());
    // Eight bytes in front, and the length goes up to the next four.
    expect((signers.map ?? []).map((e) => e.val.toXdr().length).sort((a, b) => a - b)).toEqual([8 + 64, 8 + 5264]);
  }
  // Both sign the very same thing.
  expect(new Set(digests).size).toBe(1);
});
