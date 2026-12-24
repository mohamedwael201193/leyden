// Runs the Lightning node next to the provider and keeps it running.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import type { Config } from "./config.ts";
import type { Log } from "./tools.ts";

/** Everything the node may know. The provider's Stellar key and database are not on this list. */
const PASSED_ON = [
  "LN_SEED",
  "LN_DIR",
  "LN_ESPLORA",
  "LN_BITCOIND_HOST",
  "LN_BITCOIND_PORT",
  "LN_BITCOIND_USER",
  "LN_BITCOIND_PASS",
  "LN_RGS",
  "LN_LISTEN",
  "LN_DATABASE_URL",
  "LN_DATABASE_CA",
  "LN_LOG",
  "RUST_BACKTRACE",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  // Windows programs cannot open a network connection without it.
  "SystemRoot",
];
const RESTART_MS = 5000;
const PATIENCE_MS = 25_000;

export function childEnv(env: NodeJS.ProcessEnv, lightning: Config["lightning"]): Record<string, string> {
  const out: Record<string, string> = {
    LN_NETWORK: lightning.nodeNetwork,
    LN_TOKEN: lightning.token,
    LN_HTTP: new URL(lightning.url).host,
  };
  for (const name of PASSED_ON) {
    const value = env[name];
    if (value) out[name] = value;
  }
  return out;
}

export class NodeChild {
  readonly #binary: string;
  readonly #env: Record<string, string>;
  readonly #log: Log;
  readonly #restartMs: number;
  #child: ChildProcess | null = null;
  #timer: NodeJS.Timeout | null = null;
  #stopping = false;

  constructor(binary: string, env: Record<string, string>, log: Log, restartMs = RESTART_MS) {
    this.#binary = binary;
    this.#env = env;
    this.#log = log;
    this.#restartMs = restartMs;
  }

  start(): void {
    const child = spawn(this.#binary, [], { env: this.#env, stdio: ["ignore", "inherit", "inherit"] });
    this.#child = child;
    let over = false;
    const ended = (why: string): void => {
      if (over) return;
      over = true;
      this.#child = null;
      if (this.#stopping) return;
      this.#log("the Lightning node stopped and will start again", { why });
      this.#timer = setTimeout(() => {
        this.start();
      }, this.#restartMs);
    };
    child.once("error", (e) => {
      ended(e.message);
    });
    child.once("exit", (code, signal) => {
      ended(signal ?? `code ${code ?? "unknown"}`);
    });
  }

  /** The node saves its channels and leaves the network cleanly on SIGINT, so every stop becomes one. */
  async stop(): Promise<void> {
    this.#stopping = true;
    if (this.#timer) clearTimeout(this.#timer);
    const child = this.#child;
    if (!child) return;
    await new Promise<void>((done) => {
      const force = setTimeout(() => child.kill("SIGKILL"), PATIENCE_MS);
      child.once("exit", () => {
        clearTimeout(force);
        done();
      });
      child.kill("SIGINT");
    });
  }
}
