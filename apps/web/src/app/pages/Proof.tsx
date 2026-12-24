import { Account, Contract, nativeToScVal, rpc, TransactionBuilder } from '@stellar/stellar-sdk';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { config, contractLink } from '../../lib/config';
import { jar } from '../../lib/jar';
import { useLatest } from '../../lib/live';

const NOBODY = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const CODES: Record<number, string> = { 1: 'BadAmount', 2: 'BadDeadline', 3: 'HashUsed', 4: 'NotFound', 5: 'Closed', 6: 'WrongSecret', 7: 'TooLate', 8: 'TooEarly' };

/** Asks the real contract and returns its real answer. Nothing is signed or sent. */
async function attempt(fn: string, args: Uint8Array) {
  const tx = new TransactionBuilder(new Account(NOBODY, '0'), { fee: '100', networkPassphrase: config.passphrase })
    .addOperation(new Contract(config.jar).call(fn, nativeToScVal(args, { type: 'bytes' })))
    .setTimeout(60)
    .build();
  const r = await jar.server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationError(r)) return { stopped: false, answer: 'The contract would allow this.' };
  const code = Number(/Error\(Contract, #(\d+)\)/.exec(r.error)?.[1] ?? 0);
  return { stopped: true, answer: CODES[code] ? `Refused by the contract: ${CODES[code]}` : 'Refused by the network' };
}

const fromHex = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));

type Try = { title: string; text: string; run: () => Promise<{ stopped: boolean; answer: string }> };

export function ProofPage() {
  const latest = useLatest(20).data;
  const done = latest?.find((p) => p.state === 'claimed');
  const tries: Try[] = [
    { title: 'Open the jar with a guess', text: 'Your browser makes a random secret and offers it to the contract.', run: () => attempt('claim', crypto.getRandomValues(new Uint8Array(32))) },
    ...(done
      ? [
          { title: 'Use an old secret again', text: 'The secret of a finished payment is public. Try to collect twice.', run: () => attempt('claim', fromHex(done.steps.find((s) => s.name === 'shop_paid')!.secret!)) },
          { title: 'Refund a finished payment', text: 'The shop has its money. Try to pull the dollars back anyway.', run: () => attempt('refund', fromHex(done.hash)) },
        ]
      : []),
  ];
  return (
    <div>
      <header className="head">
        <h1>Check it yourself</h1>
        <p>
          Three stops. Each one asks the real network while you watch.{' '}
          <Link className="link" to="/app/provider">
            See the provider at work
          </Link>
        </p>
      </header>
      <section className="card stop">
        <h2>
          <span className="num">1</span> Try to cheat
        </h2>
        <div className="tries">
          {tries.map((t) => (
            <Cheat key={t.title} {...t} />
          ))}
        </div>
      </section>
      <section className="card stop">
        <h2>
          <span className="num">2</span> Pay somebody we do not control
        </h2>
        <p>This Lightning address belongs to the test network&rsquo;s own faucet. After you pay it, ask its service whether the money arrived.</p>
        <div className="row">
          <Link className="btn" to="/app?code=refund@lnurl.mutinynet.com&amount=1">
            Pay it $1
          </Link>
          <Link className="btn btn--line" to="/app?try=refund">
            Try the refund
          </Link>
        </div>
      </section>
      <section className="card stop">
        <h2>
          <span className="num">3</span> Read and run the code
        </h2>
        <p>The contract has no owner, no fee and no way to change its code. The tests cover every way money can leave it.</p>
        <pre className="cmd" tabIndex={0}>
          <code>{`git clone ${config.repo}\ncd leyden/contracts/jar && cargo test`}</code>
        </pre>
        <div className="row">
          <a className="link" href={contractLink} target="_blank" rel="noreferrer">
            The contract on Stellar
          </a>
          <a className="link" href={`${config.repo}/blob/main/contracts/jar/src/lib.rs`} target="_blank" rel="noreferrer">
            Its source
          </a>
          <a className="link" href={`${config.repo}/actions`} target="_blank" rel="noreferrer">
            Automatic checks
          </a>
        </div>
      </section>
    </div>
  );
}

function Cheat({ title, text, run }: Try) {
  const [state, setState] = useState<'idle' | 'busy' | { stopped: boolean; answer: string }>('idle');
  const go = async () => {
    setState('busy');
    try {
      setState(await run());
    } catch {
      setState({ stopped: false, answer: 'The network did not answer. Please try again.' });
    }
  };
  return (
    <div className="try">
      <div>
        <h3>{title}</h3>
        <p>{text}</p>
      </div>
      <button type="button" className="btn btn--line btn--sm" disabled={state === 'busy'} onClick={() => void go()}>
        {state === 'busy' ? 'Trying' : typeof state === 'object' ? 'Try again' : 'Try it'}
      </button>
      {typeof state === 'object' && (
        <p className={`try__answer ${state.stopped ? 'is-ok' : 'is-bad'}`} role="status">
          {state.answer}
        </p>
      )}
    </div>
  );
}

