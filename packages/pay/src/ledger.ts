// Building, checking and sending Soroban transactions. Shared by wallets and the provider.
import {
  Account,
  Address,
  buildInvocationTree,
  type InvocationTree,
  type ExecuteInvocation,
  Operation,
  rpc,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { toHex } from "./hex.ts";

export type LedgerErrorCode =
  | "bad_amount"
  | "bad_deadline"
  | "hash_used"
  | "not_found"
  | "closed"
  | "wrong_secret"
  | "too_late"
  | "too_early"
  | "changed"
  | "not_accepted"
  | "small_bond"
  | "no_amount"
  | "bill_expired"
  | "old_bill"
  | "wrong_network"
  | "too_expensive"
  | "no_price"
  | "bad_bill"
  | "over_limit"
  | "not_allowed"
  | "no_dollars"
  | "no_trustline"
  | "no_account"
  | "quote_expired"
  | "quote_mismatch"
  | "strange_permission"
  | "refused"
  | "failed"
  | "expired"
  | "unknown";

export class LedgerError extends Error {
  readonly code: LedgerErrorCode;
  /** The transaction, when one was sent. */
  readonly tx: string | undefined;
  constructor(code: LedgerErrorCode, message: string, tx?: string) {
    super(message);
    this.name = "LedgerError";
    this.code = code;
    this.tx = tx;
  }
}

/** 10 and 13 come from the USDC contract, all others from the jar. The jar leaves 9 to 19 free, so no number has two meanings. */
const CONTRACT_ERRORS: Record<string | number, [LedgerErrorCode, string]> = {
  1: ["bad_amount", "The amount must be above zero."],
  2: ["bad_deadline", "The deadlines of the lock are not allowed."],
  3: ["hash_used", "This invoice is already paid, or your dollars for it are still in the jar."],
  4: ["not_found", "Nothing is locked for this invoice."],
  5: ["closed", "The dollars already left the jar."],
  6: ["wrong_secret", "The secret does not fit the lock."],
  7: ["too_late", "It is too late for this step."],
  8: ["too_early", "It is too early to take the dollars back."],
  10: ["no_dollars", "This account does not have enough USDC."],
  13: ["no_trustline", "This account cannot hold USDC yet."],
  20: ["changed", "The dollars in the jar are not the ones that the provider has seen."],
  21: ["not_accepted", "No provider has promised to pay this invoice yet."],
  22: ["small_bond", "This provider's bond is too small for this payment. Choose another one."],
  23: ["no_amount", "The invoice has no amount. Ask the shop for one with an amount."],
  24: ["bill_expired", "The invoice runs out too soon. Ask the shop for a new one."],
  25: ["wrong_network", "The invoice belongs to another Bitcoin network."],
  26: ["too_expensive", "The contract compared this price with the market and refused it."],
  27: ["no_price", "The contract cannot compare this price right now: its price oracles are silent or do not agree. Nothing was signed."],
  28: ["refused", "This step is only for payments to a shop."],
  40: ["bad_bill", "The contract cannot read this as a Lightning invoice."],
  41: ["bad_bill", "The contract found a wrong letter in the invoice."],
  42: ["bad_bill", "The contract cannot read the amount in the invoice."],
  43: ["bad_bill", "A part of the invoice breaks the rules of Lightning."],
  44: ["bad_bill", "The shop's signature does not fit the invoice."],
  // From the allowance, when a key pays that is not the owner's.
  61: ["not_allowed", "This key has no allowance any more."],
  63: ["not_allowed", "The key of the allowance has not signed."],
  64: ["not_allowed", "An allowance pays Lightning invoices. It cannot do anything else."],
  65: ["not_allowed", "This shop is not on the list of the allowance."],
  66: ["over_limit", "This is more than what is left of the allowance."],
  67: ["not_allowed", "The allowance wants a price that was checked against the market."],
  68: ["bad_bill", "The allowance cannot read this as a Lightning invoice."],
  // From a tab.
  80: ["bad_amount", "The amount must be above zero."],
  81: ["bad_deadline", "A tab lasts at least an hour and at most thirty days."],
  82: ["hash_used", "This key has had a tab already. Every tab needs a new key."],
  83: ["not_found", "There is no tab for this key."],
  84: ["closed", "The dollars already left this tab."],
  85: ["too_early", "It is too early to take the dollars back."],
  86: ["over_limit", "This is more than what is on the tab."],
  87: ["wrong_secret", "The secret does not fit the last purchase of the tab."],
};

/** The numbers of all contract errors in the log of a try that failed. */
export function errorsIn(events: readonly xdr.DiagnosticEvent[]): number[] {
  return events.flatMap(({ event: { body } }) =>
    body.v0.topics.flatMap((t) => (t.type === "scvError" && t.error.type === "sceContract" ? [t.error.contractCode] : [])),
  );
}

/** Whether the network has refused a signature in this log. It ends a call before our contracts can say anything. */
export const wrongSignatureIn = (events: readonly xdr.DiagnosticEvent[]): boolean =>
  events.some(({ event: { body } }) => body.v0.topics.some((t) => t.type === "scvError" && t.error.type === "sceCrypto"));

/** `log` has the errors from inside the call. An account that refuses a permission says why only there. */
export function readContractError(text: string, log: readonly number[] = []): LedgerError {
  const refused = text.startsWith("HostError: Error(Auth,") ? log.find((n) => n >= FROM_ALLOWANCE && n in CONTRACT_ERRORS) : undefined;
  const number = refused ?? /Error\(Contract, #(\d+)\)/.exec(text)?.[1];
  const known = number === undefined ? undefined : CONTRACT_ERRORS[number];
  if (known) return new LedgerError(known[0], known[1]);
  return new LedgerError("refused", `The ledger refused the call: ${text.split("\n")[0]?.slice(0, 200) ?? ""}`);
}

const FROM_ALLOWANCE = 60;

/** Bid for a place in the ledger, in stroops of XLM. Only the needed part is charged. */
const PLACE_FEE = "100000";

export interface CallShape {
  contract: string;
  function: string;
  /** For a call inside: its exact arguments. The outer call is always compared whole, arguments included. */
  args?: xdr.ScVal[];
  inside?: CallShape[];
}

function matches(tree: InvocationTree, wanted: CallShape | "create"): boolean {
  if (wanted === "create") return tree.type === "create" && tree.invocations.length === 0;
  if (tree.type !== "execute") return false;
  const call = tree.args as ExecuteInvocation;
  const inside = wanted.inside ?? [];
  return (
    call.source === wanted.contract &&
    call.function === wanted.function &&
    tree.invocations.length === inside.length &&
    inside.every((w, i) => {
      const t = tree.invocations[i];
      return t !== undefined && matches(t, w);
    })
  );
}

/** Whose permission an entry needs: null for the account that sends the transaction, else the contract account. */
function asked(entry: xdr.SorobanAuthorizationEntry): string | null | undefined {
  const c = entry.credentials;
  if (c.type === "sorobanCredentialsSourceAccount") return null;
  if (c.type === "sorobanCredentialsAddress") return Address.fromScAddress(c.address.address).toString();
  if (c.type === "sorobanCredentialsAddressV2") return Address.fromScAddress(c.addressV2.address).toString();
  return undefined;
}

interface Xdr {
  toXdr(format: "base64"): string;
}
const same = (a: Xdr, b: Xdr): boolean => a.toXdr("base64") === b.toXdr("base64");

/** Whether somebody would sign for this very call: the same contract, the same function and the same arguments. */
function isTheCall({ function: f }: xdr.SorobanAuthorizedInvocation, { body }: xdr.Operation): boolean {
  if (body.type !== "invokeHostFunction") return false;
  const { hostFunction: h } = body.invokeHostFunctionOp;
  if (h.type === "hostFunctionTypeInvokeContract") return f.type === "sorobanAuthorizedFunctionTypeContractFn" && same(f.contractFn, h.invokeContract);
  if (h.type === "hostFunctionTypeCreateContract") return f.type === "sorobanAuthorizedFunctionTypeCreateContractHostFn" && same(f.createContractHostFn, h.createContract);
  if (h.type === "hostFunctionTypeCreateContractV2") return f.type === "sorobanAuthorizedFunctionTypeCreateContractV2HostFn" && same(f.createContractV2HostFn, h.createContractV2);
  return false;
}

/** The arguments of the calls inside, wherever we know what they have to be. */
function argumentsFit(i: xdr.SorobanAuthorizedInvocation, wanted: CallShape): boolean {
  const { args, inside = [] } = wanted;
  const f = i.function;
  const mine = args === undefined || (f.type === "sorobanAuthorizedFunctionTypeContractFn" && f.contractFn.args.length === args.length && args.every((a, n) => same(a, f.contractFn.args[n] as Xdr)));
  return mine && inside.every((w, n) => argumentsFit(i.subInvocations[n] as xdr.SorobanAuthorizedInvocation, w));
}

/**
 * The simulation proposes what the signer would permit. Neither the contract nor the server that answers is trusted with
 * that: a second transfer could be in there, or another amount, another bill or another receiver. So we sign only when the
 * permission is, byte for byte, the call that we have built ourselves.
 */
export function checkPermission(auth: readonly xdr.SorobanAuthorizationEntry[], operation: xdr.Operation, wanted: Permission, signer: string | null = null): void {
  const good =
    auth.length === (wanted ? 1 : 0) &&
    auth.every(
      (a) =>
        wanted !== null &&
        asked(a) === signer &&
        matches(buildInvocationTree(a.rootInvocation), wanted) &&
        isTheCall(a.rootInvocation, operation) &&
        (wanted === "create" || argumentsFit(a.rootInvocation, wanted)),
    );
  if (!good) {
    throw new LedgerError("strange_permission", "The contract asked for more permission than this step needs.");
  }
}

/** "create" is the one permission that is no call: opening a new contract. */
export type Permission = CallShape | "create" | null;

export interface CallPlan {
  source: Account;
  operation: xdr.Operation;
  networkPassphrase: string;
  /** Unix seconds. The ledger ignores the transaction after this moment. */
  validUntil: number;
  permission: Permission;
  /** Set when a contract account gives the permission, and `source` only sends the transaction and pays its fee. */
  smart?: { address: string; signAuth: SignAuth };
}

/** Signs one permission for a contract account, for example with a passkey. Base64 XDR in, base64 XDR out. */
export type SignAuth = (entry: string) => Promise<string>;

/** What a public server says when it is busy for a moment: its queue is full, or too many ask at once. */
const isBusy = (e: unknown): boolean => {
  const { code, message, response } = (typeof e === "object" && e !== null ? e : {}) as { code?: unknown; message?: unknown; response?: { status?: number } };
  return code === -32004 || [429, 502, 503, 504].includes(response?.status ?? 0) || (typeof message === "string" && /queue full|too many requests/i.test(message));
};

/** Asks again when a server is only busy. Not for anything that changes the ledger. */
export async function patiently<T>(ask: () => Promise<T>, tries = 5): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await ask();
    } catch (e) {
      if (n === tries || !isBusy(e)) throw e;
      await pause(300 * 2 ** n * (0.5 + Math.random()));
    }
  }
}

/** Simulates one contract call and returns the transaction, complete except for the signature. */
export async function prepareCall(server: rpc.Server, plan: CallPlan): Promise<Transaction> {
  const sequence = plan.source.sequenceNumber();
  const build = (operation: xdr.Operation): Transaction =>
    new TransactionBuilder(new Account(plan.source.accountId(), sequence), {
      fee: PLACE_FEE,
      networkPassphrase: plan.networkPassphrase,
      timebounds: { minTime: 0, maxTime: plan.validUntil },
    })
      .addOperation(operation)
      .build();
  const simulate = async (tx: Transaction) => {
    const seen = await patiently(() => server.simulateTransaction(tx));
    if (rpc.Api.isSimulationError(seen)) throw readContractError(seen.error, errorsIn(seen.events));
    return seen;
  };
  const draft = build(plan.operation);
  const seen = await simulate(draft);
  const auth = seen.result?.auth ?? [];
  checkPermission(auth, plan.operation, plan.permission, plan.smart?.address ?? null);
  if (!plan.smart) return rpc.assembleTransaction(draft, seen).build();

  // The person signs the permission itself. Checking that signature costs the ledger work too, so a second
  // simulation with the signature in place measures the real price.
  const { signAuth } = plan.smart;
  const signed = await Promise.all(auth.map(async (a) => xdr.SorobanAuthorizationEntry.fromXdr(await signAuth(a.toXdr("base64")), "base64")));
  checkPermission(signed, plan.operation, plan.permission, plan.smart.address);
  const body = plan.operation.body;
  if (body.type !== "invokeHostFunction") throw new LedgerError("refused", "This is not a contract call.");
  const complete = build(Operation.invokeHostFunction({ func: body.invokeHostFunctionOp.hostFunction, auth: signed }));
  return rpc.assembleTransaction(complete, await simulate(complete)).build();
}

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/**
 * Sends a signed transaction and waits for the ledger's verdict.
 * "expired" is certain: the ledger moved past the transaction's last moment without it.
 * "unknown" is not: the caller has to read the ledger before it tries again.
 */
export async function sendAndWait(server: rpc.Server, tx: Transaction): Promise<string> {
  const hash = toHex(tx.hash());
  const validUntil = Number(tx.timeBounds?.maxTime ?? 0);
  const giveUpAt = Math.max(validUntil * 1000, Date.now()) + 60_000;
  let sent = false;
  let maybeSent = false;
  while (Date.now() < giveUpAt) {
    if (!sent) {
      try {
        const answer = await server.sendTransaction(tx);
        if (answer.status === "PENDING" || answer.status === "DUPLICATE") sent = true;
        // After a lost answer a refusal may only mean that the first try already arrived.
        else if (answer.status === "ERROR" && !maybeSent) {
          const why = answer.errorResult?.result.type ?? "no reason given";
          throw new LedgerError("refused", `The ledger refused the transaction (${why}).`, hash);
        }
      } catch (e) {
        if (e instanceof LedgerError) throw e;
        maybeSent = true;
      }
    }
    await pause(600);
    const found = await server.getTransaction(hash).catch(() => null);
    if (found?.status === rpc.Api.GetTransactionStatus.SUCCESS) return hash;
    if (found?.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new LedgerError("failed", "The transaction reached the ledger but failed there.", hash);
    }
    if (found && validUntil > 0 && found.latestLedgerCloseTime > validUntil) {
      throw new LedgerError("expired", "The transaction did not reach the ledger in time.", hash);
    }
  }
  throw new LedgerError("unknown", "The network did not answer. Check the lock before you try again.", hash);
}
