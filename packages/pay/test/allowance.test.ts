// The signature of an allowance key against the layout of OpenZeppelin's smart account, taken apart again and checked.
import { Address, buildAuthorizationEntryPreimage, hash, Keypair, nativeToScVal, Networks, scValToNative, xdr } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import { giveAllowance, readAllowance, signAsKey } from "../src/index.ts";

const ACCOUNT = "CDXVI4WJ2ZOZGRMPJEUR6ZNEDY3NHJUSUZTYULUS4CZ2I2BQQE7SZBCD";
const JAR = "CAOQNMXES6T6AZJ7WZRT3IIPFR7QQDLBL2HRZVK22CKVE77NWKJRLN4E";
const ALLOWANCE = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const pair = Keypair.random();
const key = { account: ACCOUNT, allowance: ALLOWANCE, rule: 3, secret: pair.secret() };

const call = (name: string, inside: xdr.SorobanAuthorizedInvocation[] = []): xdr.SorobanAuthorizedInvocation =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({ contractAddress: new Address(JAR).toScAddress(), functionName: name, args: [] })),
    subInvocations: inside,
  });
const entry = (owner: string): xdr.SorobanAuthorizationEntry =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({ address: new Address(owner).toScAddress(), nonce: 7n, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid() }),
    ),
    rootInvocation: call("pay", [call("transfer")]),
  });

test("the key signs for its own account and rule, once for each call inside", async () => {
  const signed = xdr.SorobanAuthorizationEntry.fromXdr(await signAsKey(entry(ACCOUNT).toXdr("base64"), key, Networks.TESTNET, 500), "base64");
  const c = signed.credentials;
  if (c.type !== "sorobanCredentialsAddress") throw new Error("other credentials");
  expect(c.address.signatureExpirationLedger).toBe(500);
  const said = c.address.signature;
  if (said.type !== "scvMap") throw new Error("not a struct");
  const [rules, signers] = said.map ?? [];
  expect(scValToNative(rules?.val as xdr.ScVal)).toEqual([3, 3]);
  const map = signers?.val;
  if (map?.type !== "scvMap") throw new Error("no signers");
  const [one, ...others] = map.map ?? [];
  expect(others).toEqual([]);
  const [kind, checker, publicKey] = scValToNative(one?.key as xdr.ScVal) as [string, string, Uint8Array];
  expect([kind, checker, Buffer.from(publicKey).toString("hex")]).toEqual(["External", ALLOWANCE, Buffer.from(pair.rawPublicKey()).toString("hex")]);
  // The same digest as the account works out: over itself, the rules and what the network asks to be signed.
  const payload = hash(buildAuthorizationEntryPreimage(entry(ACCOUNT), 500, Networks.TESTNET).toXdr());
  const field = (name: string, val: xdr.ScVal): xdr.ScMapEntry => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val });
  const digest = hash(
    xdr.ScVal.scvMap([field("account", new Address(ACCOUNT).toScVal()), field("context_rule_ids", nativeToScVal([3, 3], { type: "u32" })), field("signature_payload", xdr.ScVal.scvBytes(payload))]).toXdr(),
  );
  expect(pair.verify(digest, scValToNative(one?.val as xdr.ScVal) as Buffer)).toBe(true);
});

test("a permission for somebody else is never signed", async () => {
  await expect(signAsKey(entry(JAR).toXdr("base64"), key, Networks.TESTNET, 500)).rejects.toThrow(/another account/);
});

test("what is left follows the ledger's clock", () => {
  const raw = { terms: { jar: JAR, limit: 50n, period: 100n, most_over: 250, shops: [new Uint8Array(33).fill(2)] }, began: 1000n, spent: 20n };
  expect(readAllowance(raw, 1099)).toMatchObject({ left: 30n, spent: 20n, shops: ["02".repeat(33)], periodSeconds: 100 });
  expect(readAllowance(raw, 1100)).toMatchObject({ left: 50n, spent: 0n });
  expect(readAllowance(null, 1)).toBeNull();
});

test("the owner's call names the key, the limits and the contract that keeps them", () => {
  const op = giveAllowance(ACCOUNT, ALLOWANCE, pair.publicKey(), { jar: JAR, limit: 50_000_000n, periodSeconds: 86_400, mostOver: 250, shops: [] }, "For the kitchen computer");
  const body = op.body;
  if (body.type !== "invokeHostFunction" || body.invokeHostFunctionOp.hostFunction.type !== "hostFunctionTypeInvokeContract") throw new Error("no call");
  const { functionName, args } = body.invokeHostFunctionOp.hostFunction.invokeContract;
  expect(functionName.toString()).toBe("add_context_rule");
  const [kind, name, until, , policies] = args.map((a) => scValToNative(a) as unknown);
  expect([kind, name, until]).toEqual([["Default"], "For the kitchen comp", null]);
  expect(policies).toEqual({ [ALLOWANCE]: { jar: JAR, limit: 50_000_000n, most_over: 250, period: 86_400n, shops: [] } });
});
