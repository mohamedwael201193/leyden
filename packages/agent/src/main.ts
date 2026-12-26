#!/usr/bin/env node
// A Model Context Protocol server, so that an AI agent can pay over Lightning. It gets one of two keys:
//   LEYDEN_ALLOWANCE='{"account":"C…","allowance":"C…","rule":1,"secret":"S…"}'   so much for each day, week or month
//   LEYDEN_TAB='{"tab":"C…","provider":"https://…","secret":"S…"}'                 a fixed sum for many small purchases
//   node packages/agent/dist/main.js
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { z } from "zod";
import { serve } from "./server.ts";
import { AgentWallet, KeySchema, TabPassSchema } from "./wallet.ts";

function read<T>(name: string, text: string, schema: z.ZodType<T>): T {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(`${name} is not the key that the site shows. Copy all of it, with both curly brackets.`);
  }
  const key = schema.safeParse(raw);
  // Never the value itself: it holds a secret.
  if (!key.success) throw new Error(`${name} is not complete: ${key.error.issues.map((i) => i.path.join(".")).join(", ")}`);
  return key.data;
}

function walletFrom({ LEYDEN_ALLOWANCE: allowance = "", LEYDEN_TAB: tab = "" }: NodeJS.ProcessEnv): AgentWallet {
  if ((allowance === "") === (tab === "")) throw new Error("Set LEYDEN_ALLOWANCE or LEYDEN_TAB, one of them, to the key that the site shows.");
  return new AgentWallet(tab === "" ? read("LEYDEN_ALLOWANCE", allowance, KeySchema) : read("LEYDEN_TAB", tab, TabPassSchema));
}

try {
  await serve(walletFrom(process.env)).connect(new StdioServerTransport());
} catch (e) {
  // Standard output belongs to the protocol.
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
}
