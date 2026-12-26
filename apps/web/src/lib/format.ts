import { nowSeconds } from './clock';

/** Stroops are the smallest part of a dollar on Stellar: seven decimals. */
export const dollars = (stroops: string | bigint, digits = 2) => {
  const n = Number(BigInt(stroops)) / 1e7;
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits });
};
/** $2 for two dollars, and $1.50 for one and a half. */
export const plain = (stroops: string | bigint) => dollars(stroops, BigInt(stroops) % 10_000_000n === 0n ? 0 : 2);
export const sats = (n: number) => `${n.toLocaleString('en-US')} sats`;
export const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 9950 ? 1 : 0)} s`;
export const short = (s: string, a = 6, b = 6) => (s.length > a + b + 1 ? `${s.slice(0, a)}…${s.slice(-b)}` : s);
export const clock = (unix: number) => new Date(unix * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
export const day = (unix: number) => new Date(unix * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const ago = (unix: number, now = nowSeconds()) => {
  const s = Math.max(0, Math.round(now - unix));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
};
