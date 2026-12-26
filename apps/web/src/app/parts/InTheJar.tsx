import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { nowSeconds } from '../../lib/clock';
import { dollars } from '../../lib/format';
import { jarOf } from '../../lib/jar';
import { followed, keep, openOnes, type Mine } from '../../lib/memory';
import { useWallet } from '../wallet';
import { useNow } from './Ring';

type Left = { mine: Mine; amount: bigint; /** Whether a provider has promised. */ promised: boolean; /** When the way back opens, in seconds. */ backAt: number };
/** The ledger's clock moves in steps. */
const LAG = 4;

/** What the ledger still holds for this wallet, and no open page looks after. Everything that is over is remembered as over. */
async function leftInJar(address: string): Promise<Left[]> {
  const found: Left[] = [];
  for (const mine of openOnes(address, nowSeconds())) {
    if (followed.has(mine.quote.hash)) continue;
    const lock = await jarOf(mine).readLock(mine.quote.hash, mine.payer).catch(() => undefined);
    if (followed.has(mine.quote.hash) || lock === undefined || (lock === null && nowSeconds() - mine.at < 180)) continue;
    if (lock === null || lock.state === 'paid' || lock.state === 'returned') keep({ ...mine, over: true });
    else found.push({ mine, amount: lock.amount, promised: lock.state === 'accepted', backAt: lock.state === 'waiting' ? lock.acceptBy : lock.state === 'accepted' ? lock.refundAt : 0 });
  }
  return found;
}

/**
 * Dollars in the jar are never out of sight. This bar stands on every page, and it sends them home as soon as the contract
 * allows it. A wallet of one's own is asked first.
 */
export function InTheJar() {
  const w = useWallet();
  const seen = useQuery({ queryKey: ['in-the-jar', w.address], queryFn: () => leftInJar(w.address!), enabled: !!w.address, refetchInterval: 6_000 });
  const now = useNow(1000);
  const busy = useRef(new Set<string>());
  const [home, setHome] = useState<{ hash: string; amount: bigint } | null>(null);
  const [trouble, setTrouble] = useState<{ hash: string; text: string } | null>(null);
  const one = seen.data?.[0];
  /** The trouble with one payment says nothing about the next one. */
  const problem = trouble && trouble.hash === one?.mine.quote.hash ? trouble.text : null;
  const ready = !!one && now >= one.backAt + LAG;
  const send = async (l: Left) => {
    const { hash } = l.mine.quote;
    if (busy.current.has(hash) || !w.sender) return;
    busy.current.add(hash);
    setTrouble(null);
    try {
      const { xdr } = await jarOf(l.mine).refund(hash, l.mine.payer, w.sender);
      const refundTx = await jarOf(l.mine).sendRefund(await w.sign(xdr));
      keep({ ...l.mine, refundTx, over: true });
      setHome({ hash, amount: l.amount });
      void w.refresh();
    } catch (e) {
      // Anyone may send them home, so somebody else can have been faster.
      if ((await jarOf(l.mine).readLock(hash, l.mine.payer).catch(() => null))?.state === 'returned') {
        keep({ ...l.mine, over: true });
        setHome({ hash, amount: l.amount });
        void w.refresh();
      } else setTrouble({ hash, text: e instanceof Error ? e.message : 'That did not work. Please try again.' });
    } finally {
      busy.current.delete(hash);
      void seen.refetch();
    }
  };
  useEffect(() => {
    if (one && ready && w.kind !== 'own' && !problem) void send(one);
  }, [one?.mine.quote.hash, ready, w.kind, problem]);
  useEffect(() => {
    if (!home) return;
    const t = setTimeout(() => setHome(null), 9_000);
    return () => clearTimeout(t);
  }, [home]);
  const wait = one ? Math.max(0, Math.ceil(one.backAt + LAG - now)) : 0;
  return (
    <AnimatePresence initial={false} mode="wait">
      {(one || home) && (
        <motion.p key={one ? 'in' : 'home'} className={`in-jar ${one ? '' : 'is-home'}`} role={one ? undefined : 'status'} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.25 }}>
          <span>
            <Undo2 size={20} aria-hidden />
            {one ? (
              <span>
                <b className="num">{dollars(one.amount)} in the jar.</b>{' '}
                {problem ??
                  (ready
                    ? `${one.promised ? 'The provider broke its promise' : 'Nobody promised in time'}${w.kind === 'own' ? ', so you can take them back.' : '. They are on their way home.'}`
                    : one.promised
                      ? 'A provider has promised to pay, and is on it.'
                      : `If nobody promises, they go home in ${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, '0')}.`)}
              </span>
            ) : (
              <span>
                <b className="num">{dollars(home!.amount)} came home.</b> Nobody had to agree.
              </span>
            )}
            {one && ready && (w.kind === 'own' || problem) ? (
              <button type="button" className="btn btn--sm" onClick={() => void send(one)}>
                Send them home
              </button>
            ) : (
              <Link className="link" to={`/app/payments/${one?.mine.quote.hash ?? home!.hash}`}>
                See it <ArrowRight size={17} aria-hidden />
              </Link>
            )}
          </span>
        </motion.p>
      )}
    </AnimatePresence>
  );
}
