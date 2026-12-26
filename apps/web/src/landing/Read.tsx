import type { LockedBill } from '@leyden/pay';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';

import { BillText } from '../figures/BillText';
import type { Part } from '../lib/bill';
import { config, contractLink } from '../lib/config';
import { sats, short } from '../lib/format';
import { RECORDED_BILL } from '../lib/recorded';

type Answer = { state: 'reading' } | { state: 'read'; bill: LockedBill & { endsAt: number; hash: string } } | { state: 'refused' | 'silent'; why: string };

const NETWORKS: Record<string, string> = { lnbc: 'Bitcoin', lntb: 'Bitcoin test network', lntbs: 'Bitcoin signet', lnbcrt: 'Bitcoin on a developer’s computer' };
const LETTERS = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

/** The one thing here that no other contract does, with the real contract at the other end of every press. */
export function Read() {
  const ref = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  const [bill, setBill] = useState(RECORDED_BILL);
  const [text, setText] = useState(RECORDED_BILL);
  const [answer, setAnswer] = useState<Answer>({ state: 'reading' });
  // The Stellar library is large, so it comes only when somebody is about to look.
  useEffect(() => {
    const seen = new IntersectionObserver(([e]) => e?.isIntersecting && setNear(true), { rootMargin: '600px' });
    if (ref.current) seen.observe(ref.current);
    return () => seen.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    let gone = false;
    setAnswer({ state: 'reading' });
    const ask = setTimeout(async () => {
      const { jar } = await import('../lib/jar');
      try {
        const seen = await jar.readBill(text);
        if (!gone) setAnswer({ state: 'read', bill: seen });
      } catch (e) {
        const known = e as { code?: string; message?: string };
        if (!gone) setAnswer(known.code === 'bad_bill' || known.code === 'refused' ? { state: 'refused', why: known.message ?? '' } : { state: 'silent', why: 'The test network did not answer. Try again in a moment.' });
      }
    }, 200);
    return () => {
      gone = true;
      clearTimeout(ask);
    };
  }, [near, text]);
  const wrong = new Set(Array.from(text, (c, i) => (c !== bill[i] ? i : -1)).filter((i) => i >= 0));
  const spoil = (at: number) => {
    // Another letter of the same alphabet, or the letter that was there.
    const now = text[at]!;
    const next = now !== bill[at] ? bill[at]! : /\d/.test(now) && at < text.lastIndexOf('1') ? String((Number(now) + 1) % 10) : LETTERS[(LETTERS.indexOf(now) + 7) % 32]!;
    setText(text.slice(0, at) + next + text.slice(at + 1));
  };
  const paste = (raw: string) => {
    const clean = raw.trim().replace(/^lightning:/i, '').toLowerCase();
    if (!clean) return;
    setBill(clean);
    setText(clean);
  };
  const b = answer.state === 'read' ? answer.bill : null;
  const lines: { kind: Part['kind']; name: string; value: string }[] = b
    ? [
        { kind: 'amount', name: 'The shop gets', value: b.msat === 0n ? 'any amount' : sats(Number(b.msat) / 1000) },
        { kind: 'hash', name: 'Only this secret opens the jar', value: short(b.hash, 8, 8) },
        { kind: 'ends', name: 'It runs out on', value: new Date(b.endsAt * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) },
        { kind: 'signature', name: 'Signed by the shop’s node', value: short(b.node, 8, 8) },
      ]
    : [];
  return (
    <section className="read" id="read" ref={ref} aria-labelledby="read-title">
      <div className="wrap read__grid">
        <div>
          <h2 id="read-title">The contract reads the bill itself</h2>
          <p>A Lightning code is a bill that the shop&rsquo;s own node has signed. The jar takes that signature apart on the ledger. Nobody has to tell it who gets paid, how much, or until when, so nobody can lie to it.</p>
          <p>
            <b>This is the live contract.</b> Press any letter of the bill to change it.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              paste(new FormData(e.currentTarget).get('bill') as string);
            }}
          >
            <label htmlFor="read-own">Or let it read a Lightning invoice of yours, also one for real bitcoin</label>
            <div>
              <input id="read-own" name="bill" placeholder="lnbc…" spellCheck={false} autoComplete="off" onPaste={(e) => setTimeout(() => paste((e.target as HTMLInputElement).value))} />
              <button className="btn">Read it</button>
            </div>
          </form>
        </div>
        <div className={`read__paper is-${answer.state}`}>
          <BillText text={text} read={!!b} onLetter={spoil} wrong={wrong} />
          <div className="read__answer" role="status">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={answer.state === 'read' ? text : answer.state} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }}>
                {b ? (
                  <>
                    <dl className="bill__lines bill">
                      {lines.map((l) => (
                        <div key={l.name} className={`of-${l.kind}`}>
                          <dt>
                            <i className={`is-${l.kind}`} aria-hidden /> {l.name}
                          </dt>
                          <dd className="num">{l.value}</dd>
                        </div>
                      ))}
                    </dl>
                    <p className="read__foot">
                      {NETWORKS[/^(lnbcrt|lntbs|lnbc|lntb)/.exec(text)?.[1] ?? ''] ?? 'Lightning'}, read by{' '}
                      <a className="link" href={contractLink} target="_blank" rel="noreferrer">
                        contract {short(config.jar, 4, 4)}
                      </a>
                    </p>
                  </>
                ) : answer.state === 'reading' ? (
                  <div className="read__wait" aria-label="The contract is reading">
                    {[0, 1, 2, 3].map((i) => (
                      <span key={i} className="wait-bar" />
                    ))}
                  </div>
                ) : (
                  <p className="read__no">
                    <b>{answer.state === 'refused' ? 'Refused by the contract' : 'No answer'}</b>
                    {'why' in answer && answer.why}
                  </p>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
          {wrong.size > 0 ? (
            <button type="button" className="btn" onClick={() => setText(bill)}>
              Put the letter back
            </button>
          ) : (
            <button type="button" className="btn btn--line" onClick={() => spoil(Math.floor(text.length * (0.25 + Math.random() * 0.5)))}>
              Change one letter
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
