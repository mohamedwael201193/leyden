import { short } from '../../lib/format';
import { useWallet } from '../wallet';

/** Somebody else's allowance is open. It can pay, and whatever came in would belong to whoever gave it. */
export function Borrowed() {
  const wallet = useWallet();
  return (
    <div className="stack">
      <h2>This is somebody else&rsquo;s account</h2>
      <p>
        You are paying with an allowance from <span className="mono">{short(wallet.address!, 5, 5)}</span>. Dollars that come in here would be theirs. Put the allowance away to be paid yourself.
      </p>
      <button type="button" className="btn" onClick={wallet.forget}>
        Put the allowance away
      </button>
    </div>
  );
}
