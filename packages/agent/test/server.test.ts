import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, test } from "vitest";
import { serve } from "../src/server.ts";

type Wallet = Parameters<typeof serve>[0];
async function connect(wallet: Partial<Wallet>): Promise<Client> {
  const never = (): never => {
    throw new Error("not expected");
  };
  const [here, there] = InMemoryTransport.createLinkedPair();
  await serve({ left: never, read: never, payInvoice: never, payAddress: never, buy: never, ...wallet }).connect(there);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(here);
  return client;
}
const textOf = (r: unknown): string => (r as { content: { text: string }[] }).content[0]?.text ?? "";

test("an agent sees five tools, and only the three that pay are marked as such", async () => {
  const client = await connect({});
  const { tools } = await client.listTools();
  expect(tools.map((t) => [t.name, t.annotations?.readOnlyHint])).toEqual([
    ["allowance", true], ["read_invoice", true], ["pay_invoice", false], ["pay_address", false], ["buy_from_web", false],
  ]);
  // Nobody can pay without naming a limit for that payment.
  expect(tools.filter((t) => t.annotations?.readOnlyHint === false).every((t) => t.inputSchema.required?.includes("most_dollars"))).toBe(true);
});

test("it tells what is left, in dollars", async () => {
  const client = await connect({
    left: () => Promise.resolve({ jar: "C", limit: 50_000_000n, periodSeconds: 86_400, mostOver: 250, shops: [], began: 1_798_000_000, spent: 12_500_000n, left: 37_500_000n }),
  });
  expect(JSON.parse(textOf(await client.callTool({ name: "allowance" })))).toEqual({
    left_dollars: "3.75", limit_dollars: "5.00", period_hours: 24, period_ends: "2026-12-24T04:26:40.000Z", shops: "any",
  });
});

test("a payment passes on its limit, and a refusal comes back as one sentence", async () => {
  const asked: unknown[] = [];
  const client = await connect({
    payInvoice: (invoice, most) => {
      asked.push([invoice, most]);
      return Promise.reject(new Error("This is more than what is left of the allowance."));
    },
  });
  const invoice = "lntbs".padEnd(40, "q");
  const said = await client.callTool({ name: "pay_invoice", arguments: { invoice, most_dollars: 2 } });
  expect([said.isError, textOf(said)]).toEqual([true, "This is more than what is left of the allowance."]);
  expect(asked).toEqual([[invoice, 2]]);
  // Without a limit nothing reaches the wallet.
  expect((await client.callTool({ name: "pay_invoice", arguments: { invoice } })).isError).toBe(true);
  expect(asked).toHaveLength(1);
});
