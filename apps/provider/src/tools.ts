import type { ErrorCode } from "@leyden/pay";
import { setTimeout as wait } from "node:timers/promises";

/** An answer for the person at the other end: a code for the app and one plain sentence. */
export class Refusal extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "Refusal";
    this.code = code;
  }
}

export interface Clock {
  /** Unix time in milliseconds. */
  now(): number;
  /** Ends early, without an error, when the signal fires. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) => wait(ms, undefined, signal ? { signal } : {}).catch(() => undefined),
};

export const seconds = (ms: number): number => Math.floor(ms / 1000);

export type Log = (message: string, facts?: Record<string, string | number | boolean | null>) => void;

/** One JSON line per event. Callers pass named facts, never whole objects, so no secret slips in. */
export const consoleLog: Log = (message, facts = {}) => {
  console.log(JSON.stringify({ at: new Date().toISOString(), message, ...facts }));
};

/**
 * Why something failed, fit for a public log. Addresses and host names are removed, because a database
 * driver's message can name the private host it tried to reach.
 */
export const reasonOf = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e))
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<address>")
    .replace(/\b(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH)\b\s+\S+/g, "$1 <host>")
    .replace(/\b\d{1,3}(\.\d{1,3}){3}(:\d+)?\b/g, "<address>")
    .replace(/\bhost "[^"]*"/gi, 'host "<host>"')
    .slice(0, 300);

/** Keeps the last answer for a while and lets callers who arrive together share one request. */
export function remember<T>(ms: number, clock: Clock, ask: () => Promise<T>): () => Promise<T> {
  let kept: { value: T; at: number } | undefined;
  let running: Promise<T> | undefined;
  return () => {
    if (kept && clock.now() - kept.at < ms) return Promise.resolve(kept.value);
    running ??= ask()
      .then((value) => {
        kept = { value, at: clock.now() };
        return value;
      })
      .finally(() => {
        running = undefined;
      });
    return running;
  };
}
