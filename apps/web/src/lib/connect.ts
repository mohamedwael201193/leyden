import { decodeInvoice, ProviderError } from '@leyden/pay';

import { nowSeconds } from './clock';
import { provider } from './config';
import { answer, hello, newConnection, NoPayment, wanted, type Connection, type Purse } from './nwc';
import { marketPrice } from './market';
import { payFromTab, savedTab, tabPriceFor } from './tab';

/**
 * Keeps the line to the relay open, on every page of the app and for as long as one of them is open. What another app buys
 * is paid from the tab of this browser, one thing after the other.
 */
export type Bill = { invoice: string; hash: string; secret: string; what: string; stroops: string; seconds: number; at: number };
export type Line = { connection: Connection | null; state: 'off' | 'opening' | 'on' | 'lost'; bills: Bill[] };

const KEY = 'leyden.connection';
const BILLS = 'leyden.connection.bills';
const read = <T>(key: string, none: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? none;
  } catch {
    return none;
  }
};

let line: Line = { connection: read<Connection | null>(KEY, null), state: 'off', bills: read<Bill[]>(BILLS, []) };
const readers = new Set<() => void>();
const set = (more: Partial<Line>) => {
  line = { ...line, ...more };
  for (const tell of readers) tell();
};
export const seeLine = () => line;
export const onLine = (tell: () => void) => {
  readers.add(tell);
  return () => void readers.delete(tell);
};

const purse: Purse = {
  info: () => ({ alias: 'Leyden', network: 'signet', pubkey: '' }),
  async balance() {
    const tab = savedTab();
    if (!tab || tab.closeTx) return 0;
    const dollars = Number(BigInt(tab.amount) - BigInt(tab.spent)) / 1e7;
    // One percent goes to the provider, so an app that spends all of this is not refused.
    return Math.max(0, Math.floor((dollars / 1.012 / (await marketPrice())) * 1e8 - 2) * 1000);
  },
  async pay(text) {
    const bill = decodeInvoice(text);
    if (bill.network !== 'signet') throw new NoPayment('OTHER', 'This wallet runs on a test network, and the invoice does not.');
    const tab = savedTab();
    if (!tab || tab.closeTx) throw new NoPayment('OTHER', 'No tab is open in this wallet.');
    const priced = await tabPriceFor(text);
    if (!priced) throw new ProviderError('too_large', 'More than is left.');
    const paid = await payFromTab(priced.tab, text, priced.stroops);
    const market = (Number(bill.msat) / 1e11) * (await marketPrice()) * 1e7;
    const feeMsat = Math.max(0, Math.round((Number(paid.stroops) / market - 1) * Number(bill.msat)));
    const bills = [{ invoice: text, hash: bill.hash, secret: paid.secret, what: bill.description ?? '', stroops: paid.stroops, seconds: paid.seconds, at: Math.floor(nowSeconds()) }, ...line.bills].slice(0, 50);
    localStorage.setItem(BILLS, JSON.stringify(bills));
    set({ bills });
    return { secret: paid.secret, feeMsat };
  },
  find: (hash) => line.bills.find((b) => b.hash === hash) ?? null,
};

let hangUp: (() => void) | null = null;
/** Opens the line for the saved connection. Doing it twice changes nothing. */
export async function listen(): Promise<void> {
  const { connection } = line;
  if (!connection || hangUp) return;
  let over = false;
  let close = () => {};
  hangUp = () => {
    over = true;
    close();
  };
  const seen = new Set<string>();
  /** One thing after the other, in the order in which they came. */
  let queue: Promise<unknown> = Promise.resolve();
  const info = await provider.status().catch(() => null);
  const mine: Purse = { ...purse, info: () => ({ alias: 'Leyden', network: 'signet', pubkey: info?.nodeId ?? '' }) };
  const { Relay } = await import('nostr-tools/relay');
  for (let wait = 1500; !over; wait = Math.min(wait * 2, 30_000)) {
    set({ state: line.state === 'on' ? 'lost' : 'opening' });
    try {
      const relay = await Relay.connect(connection.relay, { enablePing: true });
      if (over) return relay.close();
      close = () => relay.close();
      const gone = new Promise<void>((done) => (relay.onclose = () => done()));
      await relay.publish(hello(connection, Math.floor(nowSeconds())));
      relay.subscribe([wanted(connection, Math.floor(nowSeconds()))], {
        onevent(e) {
          queue = queue.then(async () => {
            const reply = await answer(e, connection, mine, seen, Math.floor(nowSeconds()));
            if (reply) await relay.publish(reply);
          }).catch(() => undefined);
        },
      });
      set({ state: 'on' });
      wait = 1500;
      await gone;
    } catch {
      // The relay is away. The next try comes a little later.
    }
    if (!over) await new Promise((done) => setTimeout(done, wait));
  }
}

export function connect(): void {
  const connection = newConnection(Math.floor(nowSeconds()));
  localStorage.setItem(KEY, JSON.stringify(connection));
  localStorage.removeItem(BILLS);
  set({ connection, state: 'opening', bills: [] });
  void listen();
}
/** The link stops working at once, whoever has a copy of it. */
export function disconnect(): void {
  hangUp?.();
  hangUp = null;
  localStorage.removeItem(KEY);
  localStorage.removeItem(BILLS);
  set({ connection: null, state: 'off', bills: [] });
}
