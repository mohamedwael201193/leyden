import { decodeInvoice, ProviderError } from '@leyden/pay';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import * as nip04 from 'nostr-tools/nip04';
import * as nip44 from 'nostr-tools/nip44';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event, type VerifiedEvent } from 'nostr-tools/pure';
import { z } from 'zod';

/**
 * Nostr Wallet Connect (NIP-47): how Lightning apps ask a wallet to pay. Every app that speaks it can pay from the open tab,
 * and none of them has to know that the wallet holds dollars on Stellar.
 *
 * The wallet is this page. The key of the tab never leaves it, the relay in between only sees sealed letters, and the
 * contract keeps the limit: nobody can spend more than what is on the tab.
 */
export type Connection = { /** This wallet's own key, and the one that the app gets. */ service: string; app: string; made: number; relay: string };

export const RELAY = 'wss://relay.getalby.com/v1';
const INFO = 13194;
const ASK = 23194;
const ANSWER = 23195;
export const METHODS = ['get_info', 'get_balance', 'pay_invoice', 'lookup_invoice'] as const;
/** Letters that waited at the relay for longer are not opened: nobody expects a payment for them any more. */
const FRESH = 60;
const LONGEST = 20_000;

export const newConnection = (now: number, relay = RELAY): Connection => ({ service: bytesToHex(generateSecretKey()), app: bytesToHex(generateSecretKey()), made: now, relay });
const publicOf = (secret: string) => getPublicKey(hexToBytes(secret));
export const serviceOf = (c: Connection) => publicOf(c.service);
/** What the other app needs. Whoever has it can spend what is on the tab. */
export const linkOf = (c: Connection) => `nostr+walletconnect://${serviceOf(c)}?relay=${encodeURIComponent(c.relay)}&secret=${c.app}`;

/** Tells the relay's readers what this wallet can do. */
export const hello = (c: Connection, now: number): VerifiedEvent =>
  finalizeEvent({ kind: INFO, created_at: now, tags: [['encryption', 'nip44_v2 nip04']], content: METHODS.join(' ') }, hexToBytes(c.service));
/** Which letters are for us. */
export const wanted = (c: Connection, now: number) => ({ kinds: [ASK], authors: [publicOf(c.app)], '#p': [serviceOf(c)], since: now - 5 });

/** What the wallet behind it can do. Kept apart, so that the letters can be tested without a network. */
export type Purse = {
  info: () => { alias: string; network: string; pubkey: string };
  /** In thousandths of a satoshi, after the fee. */
  balance: () => Promise<number>;
  pay: (invoice: string) => Promise<{ secret: string; feeMsat: number }>;
  /** The secret of an invoice that was paid from this tab, if it was. */
  find: (hash: string) => { invoice: string; secret: string; at: number } | null;
};

const Letter = z.object({ method: z.string().max(60), params: z.record(z.string(), z.unknown()).default({}) });
const tag = (e: Event, name: string) => e.tags.find((t) => t[0] === name)?.[1];
/** A reason that the other app may read. */
export class NoPayment extends Error {
  constructor(
    readonly code: 'NOT_IMPLEMENTED' | 'INSUFFICIENT_BALANCE' | 'PAYMENT_FAILED' | 'NOT_FOUND' | 'OTHER',
    message: string,
  ) {
    super(message);
  }
}

async function act(method: string, params: Record<string, unknown>, purse: Purse): Promise<Record<string, unknown>> {
  switch (method) {
    case 'get_info':
      return { ...purse.info(), methods: [...METHODS], notifications: [] };
    case 'get_balance':
      return { balance: await purse.balance() };
    case 'pay_invoice': {
      const text = z.string().max(LONGEST).safeParse(params.invoice);
      if (!text.success) throw new NoPayment('OTHER', 'There is no invoice in this request.');
      let bill;
      try {
        bill = decodeInvoice(text.data);
      } catch (e) {
        throw new NoPayment('OTHER', e instanceof Error ? e.message : 'This is not an invoice.');
      }
      if (bill.msat === null) throw new NoPayment('OTHER', 'This invoice names no amount. Ask the shop for one that does.');
      // An app can name an amount only for an invoice without one. A different one is a mistake, and nobody should pay for it.
      if (params.amount !== undefined && String(params.amount) !== String(bill.msat)) throw new NoPayment('OTHER', 'The amount is not the one in the invoice.');
      const paid = await purse.pay(bill.text);
      return { preimage: paid.secret, fees_paid: paid.feeMsat };
    }
    case 'lookup_invoice': {
      const hash = z.string().safeParse(params.payment_hash).data ?? (typeof params.invoice === 'string' ? decodeInvoice(params.invoice).hash : '');
      const found = purse.find(hash.toLowerCase());
      if (!found) throw new NoPayment('NOT_FOUND', 'This tab has not paid that invoice.');
      const bill = decodeInvoice(found.invoice);
      return { type: 'outgoing', state: 'settled', invoice: found.invoice, description: bill.description ?? '', payment_hash: hash, preimage: found.secret, amount: Number(bill.msat ?? 0n), fees_paid: 0, created_at: found.at, settled_at: found.at };
    }
    default:
      throw new NoPayment('NOT_IMPLEMENTED', `This wallet does not know ${method}.`);
  }
}

/** Words for the app. A provider's own words are a stranger's, so they stay here. */
const refusal = (e: unknown): { code: string; message: string } => {
  if (e instanceof NoPayment) return { code: e.code, message: e.message };
  // Whoever asks again now might buy the same thing twice.
  if (e instanceof ProviderError && e.code === 'unreachable') return { code: 'OTHER', message: 'It is not known yet whether the shop was paid. Look the invoice up before you pay again.' };
  if (e instanceof ProviderError && e.code === 'old_bill') return { code: 'PAYMENT_FAILED', message: e.message };
  if (e instanceof ProviderError) return { code: e.code === 'too_large' ? 'INSUFFICIENT_BALANCE' : 'PAYMENT_FAILED', message: e.code === 'too_large' ? 'This is more than what is left on the tab. Nothing was paid.' : 'The payment did not go through.' };
  return { code: 'OTHER', message: 'The payment did not go through.' };
};

/**
 * Opens one letter, does what it asks and seals the answer. Null for everything that is not for us, is old, or was answered
 * before: `seen` remembers the letters, because a relay can bring one twice.
 */
export async function answer(e: Event, c: Connection, purse: Purse, seen: Set<string>, now: number): Promise<VerifiedEvent | null> {
  const app = publicOf(c.app);
  if (e.kind !== ASK || e.pubkey !== app || tag(e, 'p') !== serviceOf(c) || e.content.length > LONGEST * 2) return null;
  const ends = Number(tag(e, 'expiration') ?? Infinity);
  if (e.created_at < now - FRESH || e.created_at > now + FRESH || ends < now || seen.has(e.id)) return null;
  seen.add(e.id);
  const mine = hexToBytes(c.service);
  const modern = (tag(e, 'encryption') ?? '').includes('nip44');
  const key = modern ? nip44.getConversationKey(mine, app) : null;
  let letter;
  try {
    letter = Letter.parse(JSON.parse(key ? nip44.decrypt(e.content, key) : nip04.decrypt(mine, app, e.content)));
  } catch {
    return null;
  }
  const { method, params } = letter;
  const reply = await act(method, params, purse).then(
    (result) => ({ result_type: method, error: null, result }),
    (why: unknown) => ({ result_type: method, error: refusal(why), result: null }),
  );
  const text = JSON.stringify(reply);
  return finalizeEvent({ kind: ANSWER, created_at: now, tags: [['p', app], ['e', e.id]], content: key ? nip44.encrypt(text, key) : nip04.encrypt(mine, app, text) }, mine);
}
