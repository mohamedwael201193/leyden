// How many real invoices can the contract read? Asks the services of a public index that take Lightning (L402) for their
// price, one address for each service. Each answers "402 Payment Required" with a real invoice of the main network. The
// live contract reads it, and the node that it finds is compared with what our own reader finds. Nothing is paid.
//   pnpm survey
import { Jar, readChallenge } from "@leyden/pay";
import type { Invoice } from "@leyden/pay";
import { Networks } from "@stellar/stellar-sdk";
import { z } from "zod";
import { JAR, RPC_URL, USDC } from "./testnet.ts";

const INDEX = "https://402index.io/api/v1/services?protocol=l402&limit=200&offset=";
const Page = z.object({ services: z.array(z.object({ url: z.string(), http_method: z.string().nullish(), health_status: z.string().nullish() })) });
type Service = z.infer<typeof Page>["services"][number];

const jar = new Jar({ rpcUrl: RPC_URL, networkPassphrase: Networks.TESTNET, contract: JAR, token: USDC.contractId(Networks.TESTNET) });
const hostOf = (url: string): string | null => (URL.canParse(url) && url.startsWith("https://") ? new URL(url).host : null);

async function* services(): AsyncGenerator<Service> {
  for (let from = 0; from < 5000; from += 200) {
    const { services: page } = Page.parse(await (await fetch(INDEX + String(from), { signal: AbortSignal.timeout(20_000) })).json());
    if (page.length === 0) return;
    yield* page;
  }
}

/** The invoice that a service asks to be paid, or null when it asks for something else or for nothing. */
async function priceOf(s: Service): Promise<Invoice | null> {
  const post = s.http_method === "POST" ? { method: "POST", headers: { "content-type": "application/json" }, body: "{}" } : {};
  const answer = await fetch(s.url, { ...post, signal: AbortSignal.timeout(12_000) }).catch(() => null);
  await answer?.body?.cancel();
  return answer?.status === 402 ? (readChallenge(answer.headers.get("www-authenticate"))?.invoice ?? null) : null;
}

/** A few at a time, so that nobody is flooded with questions. */
async function each<A, B>(all: readonly A[], width: number, job: (a: A) => Promise<B>): Promise<B[]> {
  const out: B[] = [];
  for (let i = 0; i < all.length; i += width) out.push(...(await Promise.all(all.slice(i, i + width).map(job))));
  return out;
}

let listed = 0;
const byHost = new Map<string, Service>();
for await (const s of services()) {
  listed++;
  const host = hostOf(s.url);
  if (host !== null && (!byHost.has(host) || s.health_status === "healthy")) byHost.set(host, s);
}
const invoices = (await each([...byHost.values()], 25, priceOf)).filter((i) => i !== null);
const read = await each(invoices, 5, async (i) => {
  const seen = await jar.readBill(i.text).catch(() => null);
  return seen !== null && seen.node === i.payee && seen.hash === i.hash && seen.msat === (i.msat ?? 0n);
});
const nodes = new Set(invoices.map((i) => i.payee)).size;
console.log(`${String(listed)} addresses that take Lightning are listed, at ${String(byHost.size)} hosts`);
console.log(`${String(invoices.length)} of these hosts answered with an invoice, signed by ${String(nodes)} different Lightning nodes`);
console.log(`${String(read.filter(Boolean).length)} of ${String(invoices.length)} were read by the contract, with the same node, hash and amount`);
if (read.includes(false)) process.exitCode = 1;
