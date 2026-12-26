// Paying from a contract account: the ledger's part is played by a small stand-in that answers simulations.
import { Account, Address, Contract, Keypair, nativeToScVal, rpc, SorobanDataBuilder, xdr } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import { checkPermission, prepareCall } from "../src/index.ts";

const JAR = new Contract("CAOQNMXES6T6AZJ7WZRT3IIPFR7QQDLBL2HRZVK22CKVE77NWKJRLN4E");
const TOKEN = new Contract("CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA");
const OWNER = "CDXVI4WJ2ZOZGRMPJEUR6ZNEDY3NHJUSUZTYULUS4CZ2I2BQQE7SZBCD";
const FEES = Keypair.random().publicKey();
const lock = { contract: JAR.contractId(), function: "lock", inside: [{ contract: TOKEN.contractId(), function: "transfer" }] };

const call = (contract: Contract, name: string, inside: xdr.SorobanAuthorizedInvocation[] = []): xdr.SorobanAuthorizedInvocation =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: contract.address().toScAddress(), functionName: name, args: [] }),
    ),
    subInvocations: inside,
  });
const entry = (owner: string, root: xdr.SorobanAuthorizedInvocation, signature: xdr.ScVal = xdr.ScVal.scvVoid()): xdr.SorobanAuthorizationEntry =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({ address: new Address(owner).toScAddress(), nonce: 7n, signatureExpirationLedger: 100, signature }),
    ),
    rootInvocation: root,
  });
const wanted = (): xdr.SorobanAuthorizedInvocation => call(JAR, "lock", [call(TOKEN, "transfer")]);

/** Answers the first simulation with the permission it wants, the second with a higher price for checking a signature. */
function ledger(asks: xdr.SorobanAuthorizationEntry) {
  const seen: number[] = [];
  const answer = (minResourceFee: string, auth: xdr.SorobanAuthorizationEntry[]): rpc.Api.SimulateTransactionSuccessResponse => ({
    _parsed: true, id: "1", latestLedger: 1, events: [], minResourceFee,
    transactionData: new SorobanDataBuilder(), result: { auth, retval: xdr.ScVal.scvVoid() },
  });
  const server = {
    simulateTransaction: (tx: { operations: { auth?: xdr.SorobanAuthorizationEntry[] }[] }) => {
      seen.push(tx.operations[0]?.auth?.length ?? 0);
      return Promise.resolve(seen.length === 1 ? answer("1000", [asks]) : answer("5000", []));
    },
  } as unknown as rpc.Server;
  return { server, seen };
}
const plan = (signAuth: (e: string) => Promise<string>) => ({
  source: new Account(FEES, "41"),
  operation: JAR.call("lock"),
  networkPassphrase: "Test SDF Network ; September 2015",
  validUntil: 2_000_000_000,
  permission: lock,
  smart: { address: OWNER, signAuth },
});

test("the owner signs the permission, another account sends it, and the price includes checking the signature", async () => {
  const { server, seen } = ledger(entry(OWNER, wanted()));
  const asked: string[] = [];
  const tx = await prepareCall(server, plan((e) => {
    asked.push(e);
    return Promise.resolve(entry(OWNER, wanted(), nativeToScVal("signed")).toXdr("base64"));
  }));
  expect(asked).toHaveLength(1);
  expect(seen).toEqual([0, 1]);
  expect(tx.source).toBe(FEES);
  expect(tx.sequence).toBe("42");
  expect(Number(tx.fee)).toBeGreaterThanOrEqual(5000);
  const [operation] = tx.operations as unknown as [{ auth: xdr.SorobanAuthorizationEntry[] }];
  expect(operation.auth).toHaveLength(1);
});

test("nothing is shown to the owner when the contract asks for more, or for somebody else's permission", async () => {
  const never = (): Promise<string> => Promise.reject(new Error("the owner was asked"));
  const greedy = call(JAR, "lock", [call(TOKEN, "transfer"), call(TOKEN, "approve")]);
  await expect(prepareCall(ledger(entry(OWNER, greedy)).server, plan(never))).rejects.toThrow(/more permission/);
  await expect(prepareCall(ledger(entry(JAR.contractId(), wanted())).server, plan(never))).rejects.toThrow(/more permission/);
});

test("a signer that hands back another permission is caught", async () => {
  const swap = (): Promise<string> => Promise.resolve(entry(OWNER, call(TOKEN, "transfer")).toXdr("base64"));
  await expect(prepareCall(ledger(entry(OWNER, wanted())).server, plan(swap))).rejects.toThrow(/more permission/);
});

test("an ordinary payer never signs for a contract account by accident", () => {
  const operation = JAR.call("lock");
  expect(() => { checkPermission([entry(OWNER, wanted())], operation, lock); }).toThrow(/more permission/);
  expect(() => { checkPermission([entry(OWNER, wanted())], operation, lock, OWNER); }).not.toThrow();
});
