/**
 * Seconds between this device's clock and the ledger's. Deadlines live on the ledger, so a phone that is
 * a minute fast or slow must still see quotes and refunds open and close at the right moment.
 */
let offset = 0;
let asked: Promise<void> | null = null;

/** Reads the ledger's time once. Safe to call often. */
export function syncClock(): Promise<void> {
  asked ??= import('./jar')
    .then(({ jar }) => jar.now())
    .then((ledger) => {
      // A closed ledger is up to about six seconds old, so a small gap is the ledger, not the phone.
      const gap = ledger - Date.now() / 1000;
      offset = Math.abs(gap) > 8 ? gap : 0;
    })
    .catch(() => {
      asked = null;
    });
  return asked;
}

/** The time in seconds, set to the ledger's clock. */
export const nowSeconds = (): number => Date.now() / 1000 + offset;
