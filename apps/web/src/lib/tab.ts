import { authorization, newTabSecret, readChallenge, TabDesk, tabId, TabWallet, type Challenge, type SmartPayer } from '@leyden/pay';

import { nowSeconds } from './clock';
import { config, provider } from './config';
import { marketPrice } from './market';

/**
 * A tab that this browser has opened: dollars once, then many small purchases, and one transaction at the end. The key lives
 * in this browser. Whoever has it can spend what is on the tab, and nothing else.
 */
export type Bought = { line: number; text: string; stroops: string; seconds: number; hash: string; at: number };
export type MyTab = {
  secret: string;
  /** The contract that holds it. */
  contract: string;
  /** The provider's account on Stellar. */
  with: string;
  payer: string;
  amount: string;
  until: number;
  openTx: string;
  /** Lines of the demo shop, with their words. */
  bought: Bought[];
  spent: string;
  count: number;
  closeTx: string | null;
};

const KEY = 'leyden.tab';
const DAY = 86_400;

const kept = (): MyTab | null => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') as MyTab | null;
  } catch {
    return null;
  }
};
/** The tab of this browser. This site buys only from the contract that it was built with. */
export const savedTab = (): MyTab | null => {
  const tab = kept();
  return tab?.contract === config.tab ? tab : null;
};
/** A tab in an earlier version of the contract. Nothing more is bought from it, and its provider closes it in time. */
export const earlierTab = (): MyTab | null => {
  const tab = kept();
  return tab && tab.contract !== config.tab && !tab.closeTx && tab.until > nowSeconds() ? tab : null;
};
/** What is left to tell of a tab that is settled. Its key is of no more use and is not kept. */
export type SettledTab = Pick<MyTab, 'amount' | 'spent' | 'count' | 'openTx' | 'closeTx'> & { at: number };
const SETTLED = 'leyden.tabs';
export const settledTabs = (): SettledTab[] => {
  try {
    return JSON.parse(localStorage.getItem(SETTLED) ?? '[]') as SettledTab[];
  } catch {
    return [];
  }
};
/** When it was opened, in seconds. */
export const openedAt = (t: Pick<MyTab, 'until'>): number => t.until - DAY;
/** With the tab that was settled last at the top, and each tab once. */
export const withSettled = (list: SettledTab[], t: MyTab): SettledTab[] => {
  const { amount, spent, count, openTx, closeTx } = t;
  return [{ amount, spent, count, openTx, closeTx, at: openedAt(t) }, ...list.filter((x) => x.openTx !== openTx)].slice(0, 60);
};

export const TAB_CHANGED = 'leyden:tab';
export const keepTab = (t: MyTab | null) => {
  if (t?.closeTx != null) localStorage.setItem(SETTLED, JSON.stringify(withSettled(settledTabs(), t)));
  if (t) localStorage.setItem(KEY, JSON.stringify(t));
  else localStorage.removeItem(KEY);
  dispatchEvent(new Event(TAB_CHANGED));
};

export const desk = new TabDesk({ rpcUrl: config.rpc, networkPassphrase: config.passphrase, contract: config.tab, token: config.usdc });

type Payer = { address: string; smart: SmartPayer | undefined; sign: (xdr: string) => Promise<string> };

/** One approval, one transaction. The provider is the one whose address this site was built with. */
export async function openTab(w: Payer, stroops: string): Promise<MyTab> {
  const status = await provider.status();
  if (status.tab?.contract !== config.tab) throw new Error('This provider keeps no tabs right now.');
  const secret = newTabSecret();
  const made = await desk.open(w.address, status.provider, tabId(secret), BigInt(stroops), DAY, w.smart);
  const openTx = await desk.send(await w.sign(made.xdr));
  const tab: MyTab = { secret, contract: config.tab, with: status.provider, payer: w.address, amount: stroops, until: nowSeconds() + DAY, openTx, bought: [], spent: '0', count: 0, closeTx: null };
  keepTab(tab);
  return tab;
}

/** One for each key, so that all parts of this page count the same purchases, and buy one thing after the other. */
const wallets = new Map<string, TabWallet>();
export function walletOf({ secret }: Pick<MyTab, 'secret'>): TabWallet {
  const known = wallets.get(secret);
  if (known) return known;
  const made = new TabWallet({ contract: config.tab, networkPassphrase: config.passphrase, url: config.api, secret });
  wallets.set(secret, made);
  return made;
}

/** What an agent needs to buy from this tab. */
export const passOf = (t: Pick<MyTab, 'secret'>) => ({ tab: config.tab, provider: config.api, secret: t.secret });

/** What an invoice costs from the open tab, or null when there is none or not enough is left on it. */
export async function tabPriceFor(invoice: string): Promise<{ tab: MyTab; stroops: string } | null> {
  const tab = savedTab();
  // The provider stops half an hour before the end.
  if (!tab || tab.closeTx || tab.until - nowSeconds() < 2400) return null;
  try {
    const { stroops } = await provider.tabPrice({ tab: walletOf(tab).id, invoice });
    return BigInt(tab.spent) + BigInt(stroops) <= BigInt(tab.amount) ? { tab, stroops } : null;
  } catch {
    return null;
  }
}

/** Pays any invoice from the open tab, for this price and not more. */
export async function payFromTab(tab: MyTab, invoice: string, stroops: string, nobodyHasPaid = false): Promise<{ stroops: string; seconds: number; secret: string }> {
  const wallet = walletOf(tab);
  const paid = await wallet.buy(invoice, (BigInt(stroops) * 101n) / 100n, await market(), { nobodyHasPaid });
  const now = savedTab();
  if (now?.secret === tab.secret && wallet.state) keepTab({ ...now, spent: wallet.state.spent.toString(), count: wallet.state.count });
  return { stroops: paid.stroops.toString(), seconds: paid.seconds, secret: paid.secret };
}

/** Nothing here may cost more than this, whatever the shop asks. */
const MOST = 1_000_000n;
let price: { usd: number; at: number } | null = null;
async function market(): Promise<number> {
  if (!price || nowSeconds() - price.at > 60) price = { usd: await marketPrice(), at: nowSeconds() };
  return price.usd;
}

/** The shop that sells Franklin's advice line by line. It answers "402 Payment Required", like any shop for programs. */
export async function shopSize(): Promise<number> {
  const r = (await (await fetch(`${config.api}/api/richard`, { signal: AbortSignal.timeout(20_000) })).json()) as { lines: number };
  return r.lines;
}

/** Asks for the invoice of a line. It costs nothing, so it can happen before somebody wants it. */
export async function askLine(line: number, tries = 3): Promise<Challenge> {
  const r = await fetch(`${config.api}/api/richard/${line}`, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
  const asked = r?.status === 402 ? readChallenge(r.headers.get('www-authenticate')) : null;
  if (asked) return asked;
  // Nothing is paid yet, so asking once more costs nothing.
  if (tries <= 1) throw new Error('The shop did not say what this line costs. Try again in a moment.');
  await new Promise((done) => setTimeout(done, 900));
  return askLine(line, tries - 1);
}

/** Pays for one line from the tab and shows the shop's own secret to the shop. */
export async function buyLine(wallet: TabWallet, line: number, asked: Challenge): Promise<Bought> {
  const paid = await wallet.buy(asked.invoice.text, MOST, await market());
  const r = await fetch(`${config.api}/api/richard/${line}`, { headers: { authorization: authorization(asked, paid.secret) }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error('The line is paid, and the shop did not hand it over. Its receipt is in this browser.');
  const { text } = (await r.json()) as { text: string };
  return { line, text, stroops: paid.stroops.toString(), seconds: paid.seconds, hash: paid.hash, at: nowSeconds() };
}
