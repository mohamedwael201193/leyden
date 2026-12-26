import type { Status } from "@leyden/pay";
import type { Config } from "./config.ts";
import type { LightningNode } from "./node.ts";
import type { Price, PriceDesk } from "./price.ts";
import type { Customer } from "./customer.ts";
import type { House } from "./house.ts";
import type { Store } from "./store.ts";
import type { Tabs } from "./tabs.ts";
import { reasonOf, Refusal, remember, seconds } from "./tools.ts";
import type { Clock, Log } from "./tools.ts";

export interface Health {
  /** Null when everything needed for a payment works. */
  reason: string | null;
  canSendMsat: bigint;
  canReceiveMsat: bigint;
  height: number | null;
  nodeId: string | null;
}

export interface Purse {
  xlm(): Promise<number>;
  canReceive(): Promise<boolean>;
}

/** Older than this, the node's view of Bitcoin is not good enough to pay. */
const SYNC_SECONDS = 600;
const KEEP_MS = 3000;

export class HealthDesk {
  readonly current: () => Promise<Health>;

  constructor(node: LightningNode, purse: Purse, minXlm: number, clock: Clock, log: Log) {
    const lightning = async (): Promise<Health> => {
      const info = await node.info().catch((e: unknown) => {
        log("the Lightning node did not answer", { reason: reasonOf(e) });
        return null;
      });
      if (!info) return { reason: "The Lightning node is not running.", canSendMsat: 0n, canReceiveMsat: 0n, height: null, nodeId: null };
      const canReceiveMsat = info.channels.filter((c) => c.usable).reduce((sum, c) => sum + BigInt(c.can_receive_msat ?? 0), 0n);
      const seen = { canSendMsat: BigInt(info.can_send_msat), canReceiveMsat, height: info.height, nodeId: info.node_id };
      const age = seconds(clock.now()) - (info.synced_at ?? 0);
      if (!info.running || age > SYNC_SECONDS) {
        return { ...seen, reason: "The Lightning node is still catching up with Bitcoin." };
      }
      if (!info.channels.some((c) => c.usable)) return { ...seen, reason: "The Lightning node has no open channel yet." };
      if (info.can_send_msat === 0) return { ...seen, reason: "The Lightning node has nothing left to send." };
      return { ...seen, reason: null };
    };
    const stellar = async (): Promise<string | null> => {
      try {
        const [xlm, canReceive] = await Promise.all([purse.xlm(), purse.canReceive()]);
        if (xlm < minXlm) return "The provider's Stellar account needs XLM for fees.";
        return canReceive ? null : "The provider's Stellar account cannot receive USDC yet.";
      } catch (e) {
        log("the Stellar network did not answer", { reason: reasonOf(e) });
        return "The Stellar network does not answer right now.";
      }
    };
    this.current = remember(KEEP_MS, clock, async () => {
      const [ln, purseReason] = await Promise.all([lightning(), stellar()]);
      return { ...ln, reason: ln.reason ?? purseReason };
    });
  }
}

export async function readStatus(config: Config, health: HealthDesk, prices: PriceDesk, store: Store, customer: Pick<Customer, "sats" | "maxStroops"> | null, house: Pick<House, "payer" | "maxSats" | "left"> | null, tabs: Pick<Tabs, "offer" | "totals"> | null): Promise<Status> {
  let priceReason: string | null = null;
  const price: Promise<Price | null> = prices.current().catch((e: unknown) => {
    priceReason = e instanceof Refusal ? e.message : "There is no reliable market price right now.";
    return null;
  });
  const [now, fresh, totals, coins, left, bought] = await Promise.all([health.current(), price, store.totals(), customer?.sats() ?? 0, house?.left() ?? 0, tabs?.totals() ?? null]);
  const reason = now.reason ?? priceReason;
  const { limits, stellar } = config;
  return {
    network: stellar.network,
    lightning: config.lightning.name,
    ready: reason === null,
    reason,
    contract: stellar.contract,
    provider: stellar.key.publicKey(),
    token: stellar.token,
    canSendSats: Number(now.canSendMsat / 1000n),
    canReceiveSats: Number(now.canReceiveMsat / 1000n),
    height: now.height,
    nodeId: now.nodeId,
    price: fresh,
    limits: {
      minStroops: String(limits.minStroops),
      maxStroops: String(limits.maxStroops),
      acceptSeconds: limits.acceptSeconds,
      refundSeconds: limits.refundSeconds,
      quoteSeconds: limits.quoteSeconds,
      feeBps: limits.feeBps,
    },
    totals,
    demo: customer ? { sats: coins, maxStroops: String(customer.maxStroops) } : null,
    house: house ? { payer: house.payer, maxSats: house.maxSats, left } : null,
    tab: tabs && bought ? { ...tabs.offer, ...bought } : null,
  };
}
