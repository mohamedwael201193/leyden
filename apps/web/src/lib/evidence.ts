import { decodeInvoice, errorsIn, Jar, toHex } from '@leyden/pay';
import { sha256 as digest } from '@noble/hashes/sha2.js';
import { Asset, Networks, rpc, scValToNative, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { z } from 'zod';

/**
 * Checks every claim in docs/evidence.json against the public networks. The site runs it in the visitor's browser, and
 * `pnpm verify` runs the same code in a terminal. It never asks our provider, signs nothing and spends nothing.
 */
const HASH = z.string().regex(/^[0-9a-f]{64}$/);
export const Evidence = z.object({
  horizon: z.url(),
  rpc: z.url(),
  usdc: z.string(),
  /** The contracts, the SHA-256 of their code, and the file that GitHub has built from this source. */
  contracts: z.array(z.object({ name: z.string(), address: z.string(), code: HASH, release: z.url() })).min(1),
  payments: z.array(
    z.object({
      what: z.string(),
      ends: z.enum(['paid', 'returned']),
      /** What moved, in USDC with its seven decimals. */
      usdc: z.string().regex(/^\d+\.\d{7}$/),
      steps: z.array(z.tuple([z.enum(['pay', 'hold', 'accept', 'claim', 'refund']), HASH])),
      lightning: z.url().optional(),
      /** True when a key with an allowance paid, and not the owner of the account. */
      allowance: z.boolean().optional(),
    }),
  ),
  /** Calls that were sent although they could not work, and the number of the error with which the contract refused them. */
  thefts: z.array(z.object({ what: z.string(), call: z.string(), error: z.number().int(), tx: HASH })),
});
export type Evidence = z.infer<typeof Evidence>;

const Operations = z.object({
  _embedded: z.object({
    records: z.array(
      z.object({
        transaction_successful: z.boolean(),
        created_at: z.string(),
        parameters: z.array(z.object({ value: z.string() })),
        asset_balance_changes: z
          .array(z.object({ asset_code: z.string().optional(), asset_issuer: z.string().optional(), from: z.string(), to: z.string(), amount: z.string() }))
          .nullish(),
      }),
    ),
  }),
});
/** What a Lightning address (LUD-21) or a Cashu mint says about an invoice. */
const Settled = z.object({ settled: z.boolean().optional(), state: z.string().optional(), pr: z.string().optional(), request: z.string().optional(), payment_preimage: z.string().nullish() });

/** "skip" is never counted as good: something could not be asked right now. */
export type Line = { state: 'ok' | 'wrong' | 'skip'; text: string };
export type Part = { title: string; tx?: string; lines: Line[] };
type Ask = (url: string) => Promise<Response>;

const sha256 = (bytes: Uint8Array): string => toHex(digest(bytes));
const hex = (value: unknown): string => toHex(value as Uint8Array);
const fromHex = (text: string): Uint8Array => Uint8Array.from(text.match(/../g) ?? [], (b) => parseInt(b, 16));
const short = (text: string): string => `${text.slice(0, 8)}…`;

/** One part after the other, each as soon as it is checked. `ask` fetches a public address. */
export async function* checkEvidence(raw: unknown, ask: Ask): AsyncGenerator<Part> {
  const evidence = Evidence.parse(raw);
  const usdc = new Asset('USDC', evidence.usdc);
  const JAR = evidence.contracts[0]!.address;
  const jar = new Jar({ rpcUrl: evidence.rpc, networkPassphrase: Networks.TESTNET, contract: JAR, token: usdc.contractId(Networks.TESTNET) });
  const get = async (url: string): Promise<Response> => {
    const answer = await ask(url);
    if (!answer.ok) throw new Error(`${new URL(url).host} answered ${String(answer.status)}`);
    return answer;
  };

  /** Which rules of a contract account gave their permission. Rule 0 is the owner's. */
  const rulesOf = async (tx: string): Promise<string[]> => {
    const { envelope_xdr } = z.object({ envelope_xdr: z.string() }).parse(await (await get(`${evidence.horizon}/transactions/${tx}`)).json());
    const sent = TransactionBuilder.fromXdr(envelope_xdr, Networks.TESTNET);
    const inner = 'innerTransaction' in sent ? sent.innerTransaction : sent;
    const auth = inner.operations.flatMap((o) => (o.type === 'invokeHostFunction' ? (o.auth ?? []) : []));
    return auth.flatMap(({ credentials: c }) => {
      const signature = c.type === 'sorobanCredentialsAddress' ? c.address.signature : c.type === 'sorobanCredentialsAddressV2' ? c.addressV2.signature : null;
      const said = signature?.type === 'scvMap' ? (scValToNative(signature) as { context_rule_ids?: number[] }) : {};
      return [...new Set((said.context_rule_ids ?? []).map(String))];
    });
  };

  /** One call to the jar as the ledger recorded it. */
  const readCall = async (tx: string) => {
    const op = Operations.parse(await (await get(`${evidence.horizon}/transactions/${tx}/operations`)).json())._embedded.records[0];
    if (!op) throw new Error(`the ledger has no operation in ${short(tx)}`);
    const [contract, name, ...args] = op.parameters.map((p) => scValToNative(xdr.ScVal.fromXdr(p.value, 'base64')) as unknown);
    return { ok: op.transaction_successful, at: Date.parse(op.created_at) / 1000, contract, name, args, moved: op.asset_balance_changes?.[0] };
  };

  const part = async (title: string, tx: string | undefined, job: (check: (good: boolean, text: string) => void, skip: (text: string) => void) => Promise<void>): Promise<Part> => {
    const lines: Line[] = [];
    try {
      await job(
        (good, text) => lines.push({ state: good ? 'ok' : 'wrong', text }),
        (text) => lines.push({ state: 'skip', text }),
      );
    } catch (e) {
      lines.push({ state: 'wrong', text: `could not be checked: ${e instanceof Error ? e.message : String(e)}` });
    }
    return { title, ...(tx ? { tx } : {}), lines };
  };

  yield await part('The contracts', undefined, async (check, skip) => {
    for (const c of evidence.contracts) {
      const onChain = sha256(await jar.server.getContractWasmByContractId(c.address));
      check(onChain === c.code, `${c.name} ${short(c.address)} runs the code ${short(c.code)}`);
      // GitHub does not let a browser of another site read its files. In a terminal this is checked too.
      const file = await ask(c.release).catch(() => null);
      if (file?.ok) check(sha256(new Uint8Array(await file.arrayBuffer())) === onChain, 'that is, byte for byte, the file that GitHub built from this source');
      else skip(`the file of ${c.name} that GitHub built from this source cannot be read from here`);
    }
  });

  for (const p of evidence.payments) {
    yield await part(p.what, p.steps[0]?.[1], async (check) => {
      const calls = await Promise.all(p.steps.map(async ([wanted, tx]) => ({ wanted, tx, ...(await readCall(tx)) })));
      const lock = calls[0];
      if (!lock) throw new Error('there is no lock');
      let payer: string, payee: string, stroops: bigint, hash: string, acceptBy: bigint, node: string | null;
      if (lock.wanted === 'pay') {
        // The payer signed for the shop's own bill. The contract has read it, and here it is read once more.
        const [from, to, amount, text, until] = lock.args as [string, string, bigint, Uint8Array, bigint];
        const bill = decodeInvoice(new TextDecoder().decode(text));
        [payer, payee, stroops, acceptBy, hash, node] = [from, to, amount, until, bill.hash, bill.payee];
        check(true, `the bill in the transaction is signed by the Lightning node ${short(node)} and asks for ${String((bill.msat ?? 0n) / 1000n)} sats`);
      } else {
        const [from, to, amount, asked, until] = lock.args as [string, string, bigint, Uint8Array, bigint];
        [payer, payee, stroops, acceptBy, hash, node] = [from, to, amount, until, hex(asked), null];
      }
      check(stroops === BigInt(p.usdc.replace('.', '')), `amount ${p.usdc} USDC is what the contract was asked to lock`);
      for (const c of calls) {
        const here = c.ok && c.contract === JAR && c.name === c.wanted;
        const dollars = c.moved ? `$${Number(c.moved.amount).toFixed(2)}` : 'nothing';
        const real = c.moved?.asset_code === 'USDC' && c.moved.asset_issuer === evidence.usdc;
        const went = (from: string, to: string): boolean => real && c.moved?.from === from && c.moved.to === to && c.moved.amount === p.usdc;
        if (c.wanted === 'pay' || c.wanted === 'hold') {
          check(here && went(payer, JAR), `${c.wanted} ${short(c.tx)} put ${dollars} in the jar under the hash ${short(hash)}`);
        } else if (c.wanted === 'accept') {
          check(here && hex(c.args[0]) === hash && c.args[1] === payer && c.args[2] === stroops, `accept ${short(c.tx)} promised to pay this bill for exactly these dollars`);
        } else if (c.wanted === 'claim') {
          const fits = c.args[0] === payer && sha256(c.args[1] as Uint8Array) === hash;
          check(here && fits && went(JAR, payee), `claim ${short(c.tx)} showed a secret with exactly that SHA-256, and ${dollars} went to the payee`);
        } else {
          check(here && hex(c.args[0]) === hash && went(JAR, payer), `refund ${short(c.tx)} sent ${dollars} back to the payer`);
          check(c.at >= Number(acceptBy), `the refund came ${String(Math.round(c.at - Number(acceptBy)))} s after the deadline, and never before it`);
        }
      }
      if (p.ends === 'paid' && node !== null) {
        const receipt = await jar.receipt(hash, node);
        check(receipt !== null && sha256(fromHex(receipt.secret)) === hash, "the contract keeps the shop's secret as a receipt that any other contract can ask for");
      }
      if (p.allowance) {
        const keys = await rulesOf(lock.tx);
        check(keys.length > 0 && !keys.includes('0'), `the account let a key with an allowance sign this, not its owner (rule ${keys.join(', ')})`);
      }
      const last = calls.at(-1);
      if (p.ends === 'paid' && last) check(last.at > lock.at && last.at - lock.at < 60, `from the lock to the claim: ${String(last.at - lock.at)} s on the ledger's clock`);
      if (p.lightning !== undefined) {
        const said = Settled.parse(await (await get(p.lightning)).json());
        const paid = said.settled === true || said.state === 'PAID' || said.state === 'ISSUED';
        const same = decodeInvoice(said.pr ?? said.request ?? '').hash === hash;
        check(paid && same, `${new URL(p.lightning).host} says that the invoice with this hash was paid over Lightning`);
        if (said.payment_preimage) {
          const claim = calls.find((c) => c.name === 'claim');
          check(claim !== undefined && said.payment_preimage === hex(claim.args[1]), "the payer's receipt there is the same secret that opened the jar on Stellar");
        }
      }
    });
  }

  for (const t of evidence.thefts) {
    yield await part(`A theft that was sent for real: ${t.what.charAt(0).toLowerCase()}${t.what.slice(1)}`, t.tx, async (check, skip) => {
      const [{ ok, contract, name }, seen] = await Promise.all([readCall(t.tx), jar.server.getTransaction(t.tx)]);
      check(!ok && contract === JAR && name === t.call, `${String(name)} ${short(t.tx)} is on the ledger, failed, and moved nothing`);
      // The public server keeps reasons for about a week.
      const errors = seen.status === rpc.Api.GetTransactionStatus.NOT_FOUND ? [] : errorsIn(seen.diagnosticEventsXdr ?? []);
      if (errors.length === 0) skip('the public server no longer keeps the reason of this one');
      else check(errors.includes(t.error), `the contract's own reason: error ${String(t.error)}`);
    });
  }
}
