/**
 * Asks the demo shop's own wallet whether a bill is paid.
 * The path is a plain forward to that wallet (see vercel.json). Our provider never sees the question.
 */
export async function shopSaysPaid(check: string): Promise<boolean> {
  const url = new URL(check);
  const id = url.pathname.split('/').pop() ?? '';
  const path = url.hostname === 'cashu.mutinynet.com' && /^[\w-]{8,80}$/.test(id) ? `/shop-wallet/${id}` : check;
  const r = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error('The shop\u2019s wallet did not answer.');
  return ((await r.json()) as { state?: string }).state !== 'UNPAID';
}
