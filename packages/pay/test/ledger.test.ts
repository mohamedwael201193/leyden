import { Contract, xdr } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import { accountArg, amountArg, checkPermission, errorsIn, intoContract, patiently, readContractError } from "../src/index.ts";

const JAR = new Contract("CAOQNMXES6T6AZJ7WZRT3IIPFR7QQDLBL2HRZVK22CKVE77NWKJRLN4E");
const TOKEN = new Contract("CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA");

function call(contract: Contract, name: string, inside: xdr.SorobanAuthorizedInvocation[] = [], args: xdr.ScVal[] = []) {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: contract.address().toScAddress(), functionName: name, args }),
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
const [toGiveBack, toLock] = [JAR.call("give_back"), JAR.call("lock")];

test("the exact call passes", () => {
  expect(() => { checkPermission([entry(call(JAR, "give_back"))], toGiveBack, giveBack); }).not.toThrow();
  expect(() => { checkPermission([entry(call(JAR, "lock", [call(TOKEN, "transfer")]))], toLock, lock); }).not.toThrow();
  expect(() => { checkPermission([], toGiveBack, null); }).not.toThrow();
});

test("a hidden transfer is refused", () => {
  const hidden = entry(call(JAR, "give_back", [call(TOKEN, "transfer")]));
  expect(() => { checkPermission([hidden], toGiveBack, giveBack); }).toThrow(/more permission/);
  const second = [entry(call(JAR, "give_back")), entry(call(TOKEN, "transfer"))];
  expect(() => { checkPermission(second, toGiveBack, giveBack); }).toThrow(/more permission/);
  const deeper = entry(call(JAR, "lock", [call(TOKEN, "transfer", [call(TOKEN, "approve")])]));
  expect(() => { checkPermission([deeper], toLock, lock); }).toThrow(/more permission/);
  expect(() => { checkPermission([entry(call(TOKEN, "transfer"))], toGiveBack, null); }).toThrow(/more permission/);
});

test("a server that proposes the right call with other arguments gets no signature", () => {
  const [us, thief] = ["GDPK37RFGQ3OBYYM7D5CFB5IIBV7VZR3C232SQKBKMOEPOX4YGQ3BL4C", "GAAH4OT36RRCCAGKARGPN2HLHT2NOBVFHO4GUHA6CF7UKQ4MMV24WQ4N"];
  const args = (provider: string, amount: bigint): xdr.ScVal[] => [accountArg(us), accountArg(provider), amountArg(amount)];
  const transfer = (to: string, amount: bigint) => call(TOKEN, "transfer", [], [accountArg(us), accountArg(to), amountArg(amount)]);
  const ours = JAR.call("pay", ...args(us, 10n));
  const wanted = { contract: JAR.contractId(), function: "pay", inside: [intoContract(TOKEN.contractId(), us, JAR.contractId(), 10n)] };
  const check = (root: xdr.SorobanAuthorizedInvocation) => () => { checkPermission([entry(root)], ours, wanted); };
  expect(check(call(JAR, "pay", [transfer(JAR.contractId(), 10n)], args(us, 10n)))).not.toThrow();
  for (const bad of [
    call(JAR, "pay", [transfer(JAR.contractId(), 10n)], args(thief, 10n)),
    call(JAR, "pay", [transfer(JAR.contractId(), 1000n)], args(us, 1000n)),
    call(JAR, "pay", [transfer(JAR.contractId(), 10n)], args(us, 10n).slice(0, 2)),
    call(JAR, "pay", [transfer(thief, 10n)], args(us, 10n)),
    call(JAR, "pay", [transfer(JAR.contractId(), 11n)], args(us, 10n)),
    call(JAR, "pay", [call(TOKEN, "transfer")], args(us, 10n)),
  ]) expect(check(bad)).toThrow(/more permission/);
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

test("a server that is busy for a moment is asked again, and a real refusal is not", async () => {
  let asked = 0;
  const busy = { code: -32004, message: "preflight queue full; retry later" };
  const answer = await patiently(() => (++asked < 3 ? Promise.reject(Object.assign(new Error(), busy)) : Promise.resolve("here")));
  expect([answer, asked]).toEqual(["here", 3]);
  asked = 0;
  await expect(patiently(() => (asked++, Promise.reject(new Error("no such contract"))))).rejects.toThrow(/no such/);
  expect(asked).toBe(1);
});
