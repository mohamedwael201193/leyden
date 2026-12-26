import { Contract, xdr } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import { checkPermission, errorsIn, readContractError } from "../src/index.ts";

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

test("a refusal of an allowance says why, and not only that the permission is missing", () => {
  const event = (topics: xdr.ScVal[]): xdr.DiagnosticEvent =>
    new xdr.DiagnosticEvent({
      inSuccessfulContractCall: false,
      event: new xdr.ContractEvent({
        ext: xdr.ExtensionPoint.v0(), contractId: null, type: xdr.ContractEventType.diagnostic,
        body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics, data: xdr.ScVal.scvVoid() })),
      }),
    });
  const log = errorsIn([event([xdr.ScVal.scvSymbol("error"), xdr.ScVal.scvError(xdr.ScError.sceContract(66))]), event([xdr.ScVal.scvSymbol("fn_call")])]);
  expect(log).toEqual([66]);
  expect(readContractError("HostError: Error(Auth, InvalidAction)", log)).toMatchObject({ code: "over_limit", message: "This is more than what is left of the allowance." });
  expect(readContractError("HostError: Error(Auth, InvalidAction)", [3002]).code).toBe("refused");
  // An error of the called contract itself is not mixed up with one from an account.
  expect(readContractError("HostError: Error(Contract, #3)", [66]).code).toBe("hash_used");
});
