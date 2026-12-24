import { Contract, xdr } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import { checkPermission, readContractError } from "../src/index.ts";

const JAR = new Contract("CAOQNMXES6T6AZJ7WZRT3IIPFR7QQDLBL2HRZVK22CKVE77NWKJRLN4E");
const TOKEN = new Contract("CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA");

function call(contract: Contract, name: string, inside: xdr.SorobanAuthorizedInvocation[] = []) {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: contract.address().toScAddress(), functionName: name, args: [] }),
    ),
    subInvocations: inside,
  });
}
const entry = (rootInvocation: xdr.SorobanAuthorizedInvocation) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation,
  });

const giveBack = { contract: JAR.contractId(), function: "give_back" };
const lock = { contract: JAR.contractId(), function: "lock", inside: [{ contract: TOKEN.contractId(), function: "transfer" }] };

test("the exact call passes", () => {
  expect(() => { checkPermission([entry(call(JAR, "give_back"))], giveBack); }).not.toThrow();
  expect(() => { checkPermission([entry(call(JAR, "lock", [call(TOKEN, "transfer")]))], lock); }).not.toThrow();
  expect(() => { checkPermission([], null); }).not.toThrow();
});

test("a hidden transfer is refused", () => {
  const hidden = entry(call(JAR, "give_back", [call(TOKEN, "transfer")]));
  expect(() => { checkPermission([hidden], giveBack); }).toThrow(/more permission/);
  const second = [entry(call(JAR, "give_back")), entry(call(TOKEN, "transfer"))];
  expect(() => { checkPermission(second, giveBack); }).toThrow(/more permission/);
  const deeper = entry(call(JAR, "lock", [call(TOKEN, "transfer", [call(TOKEN, "approve")])]));
  expect(() => { checkPermission([deeper], lock); }).toThrow(/more permission/);
  expect(() => { checkPermission([entry(call(TOKEN, "transfer"))], null); }).toThrow(/more permission/);
});

test("contract errors read as plain sentences", () => {
  expect(readContractError("HostError: Error(Contract, #3)\nEvent log").code).toBe("hash_used");
  expect(readContractError("HostError: Error(Contract, #13)").code).toBe("no_trustline");
  expect(readContractError("HostError: Error(Budget, ExceededLimit)").code).toBe("refused");
});
