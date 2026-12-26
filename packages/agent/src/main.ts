#!/usr/bin/env node
// A Model Context Protocol server, so that an AI agent can pay Lightning invoices from an allowance.
//   LEYDEN_ALLOWANCE='{"account":"C…","allowance":"C…","rule":1,"secret":"S…"}' node packages/agent/dist/main.js
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { serve } from "./server.ts";
import { AgentWallet, KeySchema } from "./wallet.ts";

function keyFrom(text: string | undefined): AgentWallet {
  let raw: unknown;
  try {
    raw = JSON.parse(text ?? "");
  } catch {
    throw new Error("Set LEYDEN_ALLOWANCE to the key that the site shows when somebody gives an allowance.");
  }
  const key = KeySchema.safeParse(raw);
  // Never the value itself: it holds a secret.
  if (!key.success) throw new Error(`LEYDEN_ALLOWANCE is not complete: ${key.error.issues.map((i) => i.path.join(".")).join(", ")}`);
  return new AgentWallet(key.data);
}

try {
  await serve(keyFrom(process.env.LEYDEN_ALLOWANCE)).connect(new StdioServerTransport());
} catch (e) {
  // Standard output belongs to the protocol.
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
}
