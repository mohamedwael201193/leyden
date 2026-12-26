import { endAllowance, giveAllowance, type AllowanceKey, type AllowanceState } from '@leyden/pay';
import { Keypair } from '@stellar/stellar-sdk';

import { config } from './config';
import { jar } from './jar';
import { asOwner, friendbot, isAllowance, rulesOf, type PasskeyAccount } from './passkey';

/** An allowance that somebody holds: the key, and what its giver called it. */
export type Held = AllowanceKey & { name: string };
export type Given = { rule: number; name: string; state: AllowanceState | null };

const HELD = 'leyden.allowance';
const DAY = 86_400;

export const savedAllowance = (): Held | null => {
  try {
    return JSON.parse(localStorage.getItem(HELD) ?? 'null') as Held | null;
  } catch {
    return null;
  }
};
export const saveAllowance = (h: Held | null) => (h ? localStorage.setItem(HELD, JSON.stringify(h)) : localStorage.removeItem(HELD));

const toText = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const fromText = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0)));

/** The key travels behind the #, which a browser never sends to any server. */
export const linkOf = (h: Held) => `${location.origin}/app/spend#${toText(JSON.stringify(h))}`;
export function readLink(hash: string): Held | null {
  try {
    const h = JSON.parse(fromText(hash.replace(/^#/, ''))) as Held;
    const good = /^C[A-Z2-7]{55}$/.test(h.account) && h.allowance === config.allowance && Number.isInteger(h.rule) && h.rule > 0 && /^S[A-Z2-7]{55}$/.test(h.secret);
    return good ? { account: h.account, allowance: h.allowance, rule: h.rule, secret: h.secret, name: String(h.name ?? '').slice(0, 20) } : null;
  } catch {
    return null;
  }
}

/** The owner approves it with one touch. The new key pays its own network fees, so it gets a little test XLM first. */
export async function give(account: PasskeyAccount, name: string, stroops: string, shops: string[]): Promise<Held> {
  const pair = Keypair.random();
  const opened = friendbot(pair.publicKey());
  opened.catch(() => undefined);
  const terms = { jar: config.jar, limit: BigInt(stroops), periodSeconds: DAY, mostOver: 250, shops };
  const { value } = await asOwner(account, giveAllowance(account.address, config.allowance, pair.publicKey(), terms, name), { contract: account.address, function: 'add_context_rule' });
  await opened;
  return { account: account.address, allowance: config.allowance, rule: (value as { id: number }).id, secret: pair.secret(), name };
}

export async function given(address: string): Promise<Given[]> {
  const rules = (await rulesOf(address)).filter(isAllowance);
  return Promise.all(rules.map(async (r) => ({ rule: r.id, name: r.name, state: await jar.allowance({ account: address, allowance: config.allowance, rule: r.id }) })));
}

export const takeAway = (account: PasskeyAccount, rule: number) => asOwner(account, endAllowance(account.address, rule), { contract: account.address, function: 'remove_context_rule' });
