// A few commands for whoever runs a provider. They talk to the Lightning node on this machine.
//   node dist/door.js keys                                 prints new secrets for a .env file
//   node dist/door.js info                                 the node's id, height and channels
//   node dist/door.js address                              a Bitcoin address to fund the node
//   node dist/door.js channel <id>@<host>:<port> <sats>    opens a channel, so the node can pay
import { Keypair } from "@stellar/stellar-sdk";
import { randomBytes } from "node:crypto";
import { reasonOf } from "./tools.ts";

const USAGE = "Use one of: keys | info | address | channel <id>@<host>:<port> <sats>";

async function ask(path: string, body?: object): Promise<unknown> {
  const { LN_URL = "http://127.0.0.1:9740", LN_TOKEN } = process.env;
  if (!LN_TOKEN) throw new Error("Set LN_TOKEN to the same value the node has");
  const answer = await fetch(LN_URL + path, {
    headers: { authorization: `Bearer ${LN_TOKEN}`, "content-type": "application/json" },
    signal: AbortSignal.timeout(30_000),
    ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
  });
  const said: unknown = await answer.json();
  if (!answer.ok) throw new Error(`the node says ${JSON.stringify(said)}`);
  return said;
}

async function main([command, ...args]: string[]): Promise<unknown> {
  switch (command) {
    case "keys":
      return [
        `PROVIDER_SECRET=${Keypair.random().secret()}`,
        `LN_SEED=${randomBytes(64).toString("hex")}`,
        `LN_TOKEN=${randomBytes(24).toString("hex")}`,
      ].join("\n");
    case "info":
      return ask("/info");
    case "address":
      return ask("/address", {});
    case "channel": {
      const [peer = "", sats = ""] = args;
      const [node_id, address] = peer.split("@");
      if (!node_id || !address || !/^\d+$/.test(sats)) throw new Error(USAGE);
      return ask("/channel", { node_id, address, sats: Number(sats) });
    }
    default:
      throw new Error(USAGE);
  }
}

main(process.argv.slice(2)).then(
  (said) => {
    console.log(typeof said === "string" ? said : JSON.stringify(said, null, 2));
  },
  (e: unknown) => {
    console.error(reasonOf(e));
    process.exitCode = 1;
  },
);
