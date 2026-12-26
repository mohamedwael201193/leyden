/** Another web page can open this one with our button (public/button.js). It says who it is, and gets the receipt in the end. */
export type Receipt = { invoice: string; hash: string; secret: string };

/** The page that asked for a payment, or null. Only an address with a lock counts, or one on this computer. */
export function callerFrom(text: string | null): string | null {
  if (!text) return null;
  try {
    const url = new URL(text);
    const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    return url.origin === text && (url.protocol === 'https:' || local) ? text : null;
  } catch {
    return null;
  }
}
/** Its name for people. */
export const hostOf = (origin: string) => new URL(origin).host;

/** The browser hands this over only if the page that opened us really is at that address. Nothing else is ever told. */
export function tell(origin: string, { invoice, hash, secret }: Receipt): void {
  (window.opener as Window | null)?.postMessage({ leyden: 'paid', invoice, hash, secret }, origin);
}
