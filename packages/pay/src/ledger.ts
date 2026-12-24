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

/** Numbers 1 to 8 come from the jar, 10 and 13 from the USDC contract. */
const CONTRACT_ERRORS: Record<string, [LedgerErrorCode, string]> = {
  1: ["bad_amount", "The amount must be above zero."],
  2: ["bad_deadline", "The deadlines of the lock are not allowed."],
  3: ["hash_used", "This invoice was already used once. Ask the shop for a new one."],
  4: ["not_found", "Nothing is locked for this invoice."],
  5: ["closed", "The dollars already left the jar."],
  6: ["wrong_secret", "The secret does not fit the lock."],
  7: ["too_late", "It is too late for this step."],
  8: ["too_early", "It is too early to take the dollars back."],
  10: ["no_dollars", "This account does not have enough USDC."],
  13: ["no_trustline", "This account cannot hold USDC yet."],
};

export function readContractError(text: string): LedgerError {
  const number = /Error\(Contract, #(\d+)\)/.exec(text)?.[1];
  const known = number === undefined ? undefined : CONTRACT_ERRORS[number];
  if (known) return new LedgerError(known[0], known[1]);
  return new LedgerError("refused", `The ledger refused the call: ${text.split("\n")[0]?.slice(0, 200) ?? ""}`);
}

/** Bid for a place in the ledger, in stroops of XLM. Only the needed part is charged. */
const PLACE_FEE = "100000";

export interface CallShape {
  contract: string;
  function: string;
  inside?: CallShape[];
}

function matches(tree: InvocationTree, wanted: CallShape): boolean {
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

/**
 * The simulation proposes what the signer would permit. A hostile contract could slip a second
 * transfer in there, so we sign only when the permission is exactly the call we meant.
 */
export function checkPermission(auth: readonly xdr.SorobanAuthorizationEntry[], wanted: CallShape | null, signer: string | null = null): void {
  const good =
    auth.length === (wanted ? 1 : 0) &&
    auth.every((a) => wanted !== null && asked(a) === signer && matches(buildInvocationTree(a.rootInvocation), wanted));
  if (!good) {
    throw new LedgerError("strange_permission", "The contract asked for more permission than this step needs.");
  }
}

export interface CallPlan {
  source: Account;
  operation: xdr.Operation;
  networkPassphrase: string;
  /** Unix seconds. The ledger ignores the transaction after this moment. */
  validUntil: number;
  permission: CallShape | null;
  /** Set when a contract account gives the permission, and `source` only sends the transaction and pays its fee. */
  smart?: { address: string; signAuth: SignAuth };
}

/** Signs one permission for a contract account, for example with a passkey. Base64 XDR in, base64 XDR out. */
export type SignAuth = (entry: string) => Promise<string>;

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
    const seen = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(seen)) throw readContractError(seen.error);
    return seen;
  };
  const draft = build(plan.operation);
  const seen = await simulate(draft);
  const auth = seen.result?.auth ?? [];
  checkPermission(auth, plan.permission, plan.smart?.address ?? null);
  if (!plan.smart) return rpc.assembleTransaction(draft, seen).build();

  // The person signs the permission itself. Checking that signature costs the ledger work too, so a second
  // simulation with the signature in place measures the real price.
  const { signAuth } = plan.smart;
  const signed = await Promise.all(auth.map(async (a) => xdr.SorobanAuthorizationEntry.fromXdr(await signAuth(a.toXdr("base64")), "base64")));
  checkPermission(signed, plan.permission, plan.smart.address);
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
