/** The market price, fetched by the browser itself. The provider's price is checked against it. */
export async function marketPrice(): Promise<number> {
  const ask = async (url: string, read: (j: any) => number) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const r = await fetch(url, { signal: AbortSignal.timeout(6_000) });
    const n = read(await r.json());
    if (!Number.isFinite(n) || n <= 0) throw new Error('no price');
    return n;
  };
  return Promise.any([
    ask('https://api.coinbase.com/v2/prices/BTC-USD/spot', (j) => Number(j.data.amount)),
    ask('https://api.kraken.com/0/public/Ticker?pair=XBTUSD', (j) => Number((Object.values(j.result)[0] as { c: string[] }).c[0])),
  ]).catch(() => {
    throw new Error('Your browser could not read a market price, so it cannot check the quote.');
  });
}
