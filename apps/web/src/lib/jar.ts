import { hashArg, Jar, type Lock } from '@leyden/pay';

import { config } from './config';

const made = (contract: string) => ({ rpcUrl: config.rpc, networkPassphrase: config.passphrase, contract, token: config.usdc });

/** Kept apart from the settings, so the landing page does not load the whole Stellar library. */
export const jar = new Jar(made(config.jar));

/** The very first contract kept one lock for a hash, whoever the payer was, and it did not read bills. */
class FirstJar extends Jar {
  override async readLock(hash: string, payer: string): Promise<Lock | null> {
    const raw = (await this.ask('get', [hashArg(hash)])) as { payer: string; payee: string; amount: bigint; accept_by: bigint; refund_at: bigint; state: number } | null;
    const state = (['waiting', 'accepted', 'paid', 'returned'] as const)[raw?.state ?? -1];
    if (!raw || !state || raw.payer !== payer) return null;
    return { payer, payee: raw.payee, amount: raw.amount, acceptBy: Number(raw.accept_by), refundAt: Number(raw.refund_at), state, bill: null };
  }
  override refund(hash: string, _payer: string, caller: string) {
    return this.anybody(caller, this.contract.call('refund', hashArg(hash)));
  }
}

/**
 * No contract can be changed, so a new version is a new contract, and what was paid through an earlier one is still in there.
 * This site only ever asks these, whatever a browser remembers.
 */
const earlier = new Map<string, Jar>();
for (const c of ['CDVRH6GKGBICR2RRX6H62R37EEJR3KTDGBS3D2QD4NBQVAPZGXXQL2GZ', 'CC72MEWFYJXWQIO6KEWVJXTQTYXHLL3BK4HCUQBLD5SQHOY2JHBHLSOV', 'CAWO4MCPBKCAT5A36EIZLIGHKCR3DGFIHS5ZVH5LFBFQXJPXA7DKUKKP', 'CDTKEVYUKATYJP66POQ26G6MEKWHPP2OD3WY5X35NA5EVJWFZNBHBUS2', 'CAZ6RQF3TOIYS25I2ZYZZOGWVFCAWOJMDY44KCFLMQK2774IBF6MGK6O']) earlier.set(c, new Jar(made(c)));
for (const c of ['CDXVI4WJ2ZOZGRMPJEUR6ZNEDY3NHJUSUZTYULUS4CZ2I2BQQE7SZBCD', 'CD3BYLN73LEMAGVIL7YXLISUHTLAS3UVIZD7XTFGB5ILLTFIIMJTJRHU']) earlier.set(c, new FirstJar(made(c)));

/** The contract that holds this payment. */
export const jarOf = (payment?: { quote: { contract: string } }): Jar => earlier.get(payment?.quote.contract ?? '') ?? jar;
