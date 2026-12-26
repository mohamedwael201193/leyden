// Two or three providers on one machine behind one port, for a host that gives a service only one. The first one answers
// at the root, the others under SECOND_PATH and THIRD_PATH. Each is a program of its own with its own account, purse and
// memory: they share nothing but the machine.
//
// The second one takes every setting that starts with SECOND_ in place of the setting without it, the third THIRD_:
//   SECOND_PATH=/light SECOND_PROVIDER_SECRET=S… SECOND_LIGHTNING_WALLET=ecash SECOND_ECASH_MINT_URL=https://…
import { fork } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createServer, request } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { consoleLog as log } from "./tools.ts";

const GUESTS = ["SECOND_", "THIRD_"] as const;
/** These belong to the first provider's own Lightning node, to its own visitors, or to how much it may lose. */
const NOT_SHARED = /^(LN_|SHOP_LN_|HOUSE_|BOND_|MIN_STROOPS|MAX_)/;
/** What a guest with real money may lose, unless its own settings say something else: a cent to a dollar for each payment. */
const SMALL: Env = { MIN_STROOPS: "100000", MAX_STROOPS: "10000000", MAX_OPEN_STROOPS: "50000000", BOND_STROOPS: "20000000", TAB_MAX_STROOPS: "20000000" };

export type Env = Record<string, string | undefined>;
export interface Guest {
  /** Requests under this path are for it. */
  path: string;
  env: Env;
}

/** The settings of all programs, each on a port that only this machine can reach. */
export function settingsOf(env: Env): { first: Env; guests: Guest[] } {
  const shared = Object.fromEntries(Object.entries(env).filter(([k]) => !GUESTS.some((g) => k.startsWith(g))));
  // This door is one more proxy between them and the world.
  const inside = { HOST: "127.0.0.1", TRUST_PROXY: String(Number(env.TRUST_PROXY ?? "0") + 1) };
  const base = (env.PUBLIC_URL ?? "").replace(/\/+$/, "");
  const accounts = new Set([shared.PROVIDER_SECRET]);
  const databases = new Set([shared.DATABASE_URL]);
  const files = new Set([shared.SQLITE_PATH]);
  const guests = GUESTS.flatMap((mine, i) => {
    const own: Env = Object.fromEntries(Object.entries(env).flatMap(([k, v]) => (k.startsWith(mine) ? [[k.slice(mine.length), v]] : [])));
    // The first guest is why this program was started. The others are only there if they have a path.
    if (i > 0 && !own.PATH) return [];
    if (own.PROVIDER_SECRET === undefined || accounts.has(own.PROVIDER_SECRET)) {
      throw new Error(`Wrong settings. Every provider needs an account of its own, here in ${mine}PROVIDER_SECRET`);
    }
    if (own.DATABASE_URL === undefined ? shared.DATABASE_URL !== undefined : databases.has(own.DATABASE_URL)) {
      throw new Error(`Wrong settings. Every provider needs a memory of its own, here in ${mine}DATABASE_URL`);
    }
    // Without Postgres the memory is a file, and each one gets its own.
    if (own.DATABASE_URL === undefined) own.SQLITE_PATH ??= `data/${mine.toLowerCase()}provider.sqlite`;
    if (own.SQLITE_PATH !== undefined && files.has(own.SQLITE_PATH)) {
      throw new Error(`Wrong settings. Every provider needs a memory of its own, here in ${mine}SQLITE_PATH`);
    }
    files.add(own.SQLITE_PATH);
    accounts.add(own.PROVIDER_SECRET);
    databases.add(own.DATABASE_URL);
    const { PATH = "second", ...rest } = own;
    const path = `/${PATH.replace(/^\/+|\/+$/g, "")}`;
    // The contract for tabs belongs to a network, like the jar. A guest on another one has to name its own.
    const elsewhere = own.STELLAR_NETWORK !== undefined && own.STELLAR_NETWORK !== (shared.STELLAR_NETWORK ?? "testnet");
    const guest: Env = {
      ...Object.fromEntries(Object.entries(shared).filter(([k]) => !NOT_SHARED.test(k))),
      ...(base === "" ? {} : { PUBLIC_URL: base + path }),
      ...(elsewhere ? { TAB_CONTRACT: undefined } : {}),
      ...(own.STELLAR_NETWORK === "mainnet" ? SMALL : {}),
      ...rest,
      ...inside,
      PORT: String(8792 + i),
    };
    return [{ path, env: guest }];
  });
  return { first: { ...shared, ...inside, PORT: "8791" }, guests };
}

/** Passes a request on, with the path that the program behind the door knows. Answers may be endless streams. */
export function door(home: string, guests: { path: string; port: string }[]) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const url = req.url ?? "/";
    const guest = guests.find(({ path }) => url === path || url.startsWith(`${path}/`) || url.startsWith(`${path}?`));
    const came = [req.headers["x-forwarded-for"], req.socket.remoteAddress].flat().filter(Boolean).join(", ");
    const onward = request(
      {
        host: "127.0.0.1",
        port: guest?.port ?? home,
        method: req.method,
        path: guest ? url.slice(guest.path.length).replace(/^(?!\/)/, "/") : url,
        headers: { ...req.headers, "x-forwarded-for": came },
      },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    onward.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not_ready", message: "This provider is starting. Try again in a moment." }));
    });
    // Whoever hangs up in front must not leave a stream open behind.
    res.on("close", () => onward.destroy());
    req.pipe(onward);
  };
}

function run(): void {
  const { first, guests } = settingsOf(process.env);
  const program = fileURLToPath(new URL("./main.js", import.meta.url));
  const children = new Set<ChildProcess>();
  let stopping = false;
  const start = (name: string, env: Env, failed: () => void): void => {
    const child = fork(program, { env, execArgv: process.execArgv });
    children.add(child);
    child.once("exit", (code) => {
      children.delete(child);
      if (stopping) {
        if (children.size === 0) process.exit(0);
        return;
      }
      log("a provider stopped", { name, code });
      failed();
    });
  };
  // Without the first one this copy is of no use, and the host starts a complete one. The others are only guests.
  start("first", first, () => process.exit(1));
  for (const { path, env } of guests) {
    const again = (): void => {
      if (stopping) return;
      start(path, env, () => setTimeout(again, 15_000));
    };
    again();
  }
  createServer(door(first.PORT ?? "", guests.map(({ path, env }) => ({ path, port: env.PORT ?? "" })))).listen(Number(process.env.PORT ?? 8787), process.env.HOST ?? "0.0.0.0");
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      stopping = true;
      for (const child of children) child.kill(signal);
    });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) run();
