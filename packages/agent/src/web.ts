// Asking web addresses that strangers have written. A browser keeps such a request away from the network around it, and a
// program has to do that itself.
import { safeUrl } from "@leyden/pay";
import { lookup } from "node:dns/promises";
import { BlockList, isIPv4 } from "node:net";

const inside = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) {
  inside.addSubnet(net, bits, "ipv4");
}
for (const [net, bits] of [["::", 127], ["64:ff9b::", 96], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) inside.addSubnet(net, bits, "ipv6");

/** Whether an address belongs to this machine or to the network around it. */
export const isInside = (ip: string): boolean => {
  const old = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1] ?? ip;
  return inside.check(old, isIPv4(old) ? "ipv4" : "ipv6");
};

const MOST_HOPS = 3;

/** Like `fetch`, only for public web addresses, and it looks at every address on the way before it goes there. */
export async function web(address: string, init: RequestInit): Promise<Response> {
  let url = safeUrl(address);
  for (let hop = 0; hop <= MOST_HOPS; hop++) {
    const found = await lookup(url.hostname, { all: true });
    if (found.length === 0 || found.some((a) => isInside(a.address))) throw new Error("this address leads into a private network");
    // What proves a payment belongs to the one service that was paid, and goes with nobody's redirect.
    if (hop > 0) init = { ...init, headers: { accept: "*/*" } };
    const answer = await fetch(url, { ...init, redirect: "manual" });
    const next = answer.status >= 300 && answer.status < 400 ? answer.headers.get("location") : null;
    if (next === null) return answer;
    url = safeUrl(new URL(next, url).href);
  }
  throw new Error("this address sends us around in circles");
}
