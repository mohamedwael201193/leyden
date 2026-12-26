import { ArrowLeft, Store } from 'lucide-react';
import { useEffect, useRef } from 'react';

import { hostOf, tell, type Receipt } from '../../lib/caller';
import { stepOf } from '../../lib/live';
import type { Pay } from '../usePay';

const receiptOf = (flow: Pay): Receipt | null => {
  if (flow.phase === 'tabpaid' && flow.fromTab?.paid) return { invoice: flow.fromTab.invoice.text, hash: flow.fromTab.invoice.hash, secret: flow.fromTab.paid.secret };
  const secret = flow.phase === 'done' && flow.payment && stepOf(flow.payment, 'shop_paid')?.secret;
  return secret && flow.priced ? { invoice: flow.priced.invoice.text, hash: flow.priced.quote.hash, secret } : null;
};

/** Who asked for this payment, when it began on another page. In the end that page gets the shop's receipt. */
export function Caller({ origin, flow }: { origin: string; flow: Pay }) {
  const told = useRef<string | null>(null);
  const receipt = receiptOf(flow);
  useEffect(() => {
    if (!receipt || told.current === receipt.hash) return;
    told.current = receipt.hash;
    tell(origin, receipt);
  }, [origin, receipt?.hash]);
  return (
    <p className="caller" role="status">
      <Store size={20} aria-hidden />
      <span>
        <b>{hostOf(origin)}</b> {receipt ? 'has the receipt.' : 'asked for this payment. It gets the receipt and nothing else.'}
      </span>
      {receipt && (
        <button type="button" className="btn btn--sm" onClick={() => window.close()}>
          <ArrowLeft size={17} aria-hidden /> Back to the page
        </button>
      )}
    </p>
  );
}
