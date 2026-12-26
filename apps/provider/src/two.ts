// Two providers on one machine behind one port, for a host that gives a service only one. The first one answers at the
// root, the second one under SECOND_PATH. Each is a program of its own with its own account, purse and memory: they
// share nothing but the machine.
//
// The second one takes every setting that starts with SECOND_ in place of the setting without it:
//   SECOND_PATH=/light SECOND_PROVIDER_SECRET=S… SECOND_LIGHTNING_WALLET=ecash SECOND_ECASH_MINT_URL=https://…
import { fork } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createServer, request } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { consoleLog as log } from "./tools.ts";

const MINE = "SECOND_";
/** These belong to the first provider's own Lightning node. */
const NODE_ONLY = /^(LN_|SHOP_LN_)/;

export type Env = Record<string, string | undefined>;

/** The settings of both programs, each on a port that only this machine can reach. */
export function settingsOf(env: Env): { path: string; first: Env; second: Env } {
  const path = `/${(env.SECOND_PATH ?? "second").replace(/^\/+|\/+$/g, "")}`;
  const shared = Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith(MINE)));
  const own = Object.fromEntries(Object.entries(env).flatMap(([k, v]) => (k.startsWith(MINE) && k !== "SECOND_PATH" ? [[k.slice(MINE.length), v]] : [])));
  if (own.PROVIDER_SECRET === undefined || own.PROVIDER_SECRET === shared.PROVIDER_SECRET) {
    throw new Error("Wrong settings. The second provider needs an account of its own in SECOND_PROVIDER_SECRET");
  }
  // This door is one more proxy between them and the world.
  const trust = String(Number(env.TRUST_PROXY ?? "0") + 1);
  const inside = { HOST: "127.0.0.1", TRUST_PROXY: trust };
  const base = (env.PUBLIC_URL ?? "").replace(/\/+$/, "");
  return {
    path,
    first: { ...shared, ...inside, PORT: "8791" },
    second: {
      ...Object.fromEntries(Object.entries(shared).filter(([k]) => !NODE_ONLY.test(k))),
      ...(base === "" ? {} : { PUBLIC_URL: base + path }),
      ...own,
      ...inside,
      PORT: "8792",
    },
  };
}

/** Passes a request on, with the path that the program behind the door knows. Answers may be endless streams. */
export function door(path: string, ports: [string, string]) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const url = req.url ?? "/";
    const second = url === path || url.startsWith(`${path}/`) || url.startsWith(`${path}?`);
    const came = [req.headers["x-forwarded-for"], req.socket.remoteAddress].flat().filter(Boolean).join(", ");
    const onward = request(
      {
        host: "127.0.0.1",
        port: second ? ports[1] : ports[0],
        method: req.method,
        path: second ? url.slice(path.length).replace(/^(?!\/)/, "/") : url,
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
  const { path, first, second } = settingsOf(process.env);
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
  // Without the first one this copy is of no use, and the host starts a complete one. The second one is only a guest.
  start("first", first, () => process.exit(1));
  const guest = (): void => {
    start("second", second, () => setTimeout(guest, 15_000));
  };
  guest();
  createServer(door(path, [first.PORT ?? "", second.PORT ?? ""])).listen(Number(process.env.PORT ?? 8787), process.env.HOST ?? "0.0.0.0");
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      stopping = true;
      for (const child of children) child.kill(signal);
    });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) run();
