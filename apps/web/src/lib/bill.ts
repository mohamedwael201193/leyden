/** Which letters of a Lightning invoice say what, so that a person can see it. The contract reads the same letters. */
export type Part = { kind: 'network' | 'amount' | 'date' | 'hash' | 'about' | 'ends' | 'other' | 'signature' | 'sum'; text: string };

const LETTERS = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const KINDS: Record<string, Part['kind']> = { p: 'hash', d: 'about', h: 'about', x: 'ends' };
const [DATE, SIGNATURE, SUM] = [7, 104, 6];

export function partsOf(invoice: string): Part[] {
  const text = invoice.trim().toLowerCase();
  const border = text.lastIndexOf('1');
  const head = /^(lnbcrt|lntbs|lnbc|lntb)(\d*[munp]?)$/.exec(text.slice(0, Math.max(0, border)));
  const rest = text.slice(border + 1);
  if (!head || rest.length < DATE + SIGNATURE + SUM) return [{ kind: 'other', text }];
  const parts: Part[] = [{ kind: 'network', text: head[1]! }];
  if (head[2]) parts.push({ kind: 'amount', text: head[2] });
  parts.push({ kind: 'other', text: '1' }, { kind: 'date', text: rest.slice(0, DATE) });
  const end = rest.length - SUM - SIGNATURE;
  for (let at = DATE; at < end; ) {
    // One letter for the kind, two for the length, then the content.
    const long = LETTERS.indexOf(rest[at + 1] ?? '') * 32 + LETTERS.indexOf(rest[at + 2] ?? '');
    const next = Math.min(end, at + 3 + Math.max(0, long));
    parts.push({ kind: KINDS[rest[at]!] ?? 'other', text: rest.slice(at, next) });
    at = next;
  }
  parts.push({ kind: 'signature', text: rest.slice(end, end + SIGNATURE) }, { kind: 'sum', text: rest.slice(end + SIGNATURE) });
  return parts;
}
