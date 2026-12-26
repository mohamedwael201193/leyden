import { accountArg, amountArg, billArg, countArg, decodeInvoice, hashArg, timeArg } from '@leyden/pay';
import { Account, Contract, rpc, TransactionBuilder, type xdr } from '@stellar/stellar-sdk';
import { ArrowUpRight, ShieldCheck, ShieldX } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { config, contractLink, hasReal, provider, txLink } from '../../lib/config';
import { jar } from '../../lib/jar';
import { useLatest, useStatus } from '../../lib/live';
import { marketPrice } from '../../lib/market';
import { SelfCheck } from '../parts/SelfCheck';

const NOBODY = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const CODES: Record<number, string> = {
  1: 'BadAmount', 2: 'BadDeadline', 3: 'HashUsed', 4: 'NotFound', 5: 'Closed', 6: 'WrongSecret', 7: 'TooLate', 8: 'TooEarly', 20: 'Changed', 21: 'NotAccepted', 22: 'BondTooSmall',
  23: 'OpenAmount', 24: 'BillExpired', 25: 'OtherNetwork', 26: 'TooExpensive', 27: 'NoPrice', 40: 'NotABill', 41: 'WrongChecksum', 42: 'BadBillAmount', 43: 'BadField', 44: 'BadSignature',
};

/** Asks the real contract and returns its real answer. Nothing is signed or sent. */
async function attempt(fn: string, ...args: xdr.ScVal[]) {
  const tx = new TransactionBuilder(new Account(NOBODY, '0'), { fee: '100', networkPassphrase: config.passphrase })
    .addOperation(new Contract(config.jar).call(fn, ...args))
    .setTimeout(60)
    .build();
  const r = await jar.server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationError(r)) return { stopped: false, answer: 'The contract would allow this.' };
  const code = Number(/Error\(Contract, #(\d+)\)/.exec(r.error)?.[1] ?? 0);
  return { stopped: true, answer: CODES[code] ? `Refused by the contract: ${CODES[code]}` : 'Refused by the network' };
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/** Hands the contract a fresh bill of the demo shop, for a price of our choice, after somebody has laid hands on it. */
async function pay(us: string, change: (bill: string) => string, timesTheMarket: number) {
  const { invoice: bill } = await provider.shopInvoice({ stroops: '15000000', item: 'espresso' });
  const [market, now] = await Promise.all([marketPrice(), jar.now()]);
  const worth = (Number(decodeInvoice(bill).msat) / 1e11) * market;
  const amount = BigInt(Math.round(worth * timesTheMarket * 1e7));
  // At most 2.5 percent above the market, the limit that this app signs for.
  return attempt('pay', accountArg(us), accountArg(us), amountArg(amount), billArg(change(bill)), timeArg(now + 120), timeArg(now + 172_800), countArg(250));
}

/** The kind of change that a thief on the way would make: one letter somewhere in the middle. */
const oneLetter = (bill: string) => {
  const at = Math.floor(bill.length / 2);
  return bill.slice(0, at) + (bill[at] === 'q' ? 'p' : 'q') + bill.slice(at + 1);
};

type Try = { title: string; text: string; /** The same theft, sent for real once. */ sent?: string; /** This one is no theft, and has to be allowed. */ honest?: boolean; run: () => Promise<{ stopped: boolean; answer: string }> };

/** Five calls that went out although they could not work (`pnpm demo:attacks`). The ledger keeps them, and `pnpm verify` checks them. */
const SENT = {
  letter: '722995131ea0c31fe3428d4377231d1ca36088701938deee3c80fea7e70b1321',
  price: '55a41a76136a6a7af3704eb5ab7b333eba70b7f71ed1c7abff0329bb91cbbe45',
  guess: 'e7b5c24efd5a97dcbf8939ed51f759ba2b7fc79237accd83c66af70e92e6458f',
  again: '6079d2dc35e0a25089b6ea97d5e9add03f7c3f491d33db3113b5d557c8f4224c',
  refund: 'c1d6c3068a87db05742d1d4fcc12f337af0624919b10f36d3dfd34def25a2a24',
};

export function ProofPage() {
  const latest = useLatest(20).data;
  const us = useStatus().data?.provider;
  const done = latest?.find((p) => p.state === 'claimed');
  const secret = done?.steps.find((s) => s.name === 'shop_paid')?.secret;
  // The public list leaves the payer out. The payment itself knows.
  const whose = async () => (await provider.payment(done!.hash)).payer!;
  const tries: Try[] = [
    ...(us
      ? [
          { title: 'First an honest one: the right bill, at the right price', text: 'A contract that refuses everything would look just as safe. This one has to pass.', honest: true, run: () => pay(us, (b) => b, 1.01) },
          { title: 'Change one letter of the shop’s bill', text: 'A thief on the way changes the bill, so that the money goes somewhere else. The contract reads the bill itself.', sent: SENT.letter, run: () => pay(us, oneLetter, 1.01) },
          { title: 'Charge a tenth too much', text: 'The contract knows what the shop gets, and asks a price oracle on Stellar what that is worth.', sent: SENT.price, run: () => pay(us, (b) => b, 1.1) },
        ]
      : []),
    ...(done && secret
      ? [
          { title: 'Open the jar with a guess', text: 'Your browser makes a random secret and offers it for a real payment.', sent: SENT.guess, run: async () => attempt('claim', accountArg(await whose()), hashArg(hex(crypto.getRandomValues(new Uint8Array(32))))) },
          { title: 'Use an old secret again', text: 'The secret of a finished payment is public. Try to collect twice.', sent: SENT.again, run: async () => attempt('claim', accountArg(await whose()), hashArg(secret)) },
          { title: 'Refund a finished payment', text: 'The shop has its money. Try to pull the dollars back anyway.', sent: SENT.refund, run: async () => attempt('refund', hashArg(done.hash), accountArg(await whose())) },
        ]
      : []),
  ];
  return (
    <div>
      <header className="head">
        <h1>Check it yourself</h1>
        <p>
          {hasReal ? 'Five' : 'Four'} stops. Each one asks the real network while you watch.{' '}
          <Link className="link" to="/app/provider">
            See the provider at work
          </Link>
        </p>
      </header>
      <section className="card stop">
        <h2>
          <span className="num">1</span> Let your browser check every claim
        </h2>
        <SelfCheck />
      </section>
      <section className="card stop">
        <h2>
          <span className="num">2</span> Try to cheat
        </h2>
        <div className="tries">
          {tries.map((t) => (
            <Cheat key={t.title} {...t} />
          ))}
        </div>
      </section>
      <div className={hasReal ? 'stops' : 'stops is-one'}>
        <section className="card stop">
          <h2>
            <span className="num">3</span> Pay somebody we do not control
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
        {hasReal && (
          <section className="card stop">
            <h2>
              <span className="num">4</span> Get real bitcoin from us
            </h2>
            <p>Bring an invoice from your own Lightning wallet. We put real dollars into the same contract on the main network, and your wallet gets real bitcoin.</p>
            <div className="row">
              <Link className="btn" to="/app/real">
                Bring an invoice
              </Link>
            </div>
          </section>
        )}
      </div>
      <section className="card stop">
        <h2>
          <span className="num">{hasReal ? 5 : 4}</span> Read and run the code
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

function Cheat({ title, text, sent, honest = false, run }: Try) {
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
      <div className="try__row">
        <button type="button" className="btn btn--line btn--sm" disabled={state === 'busy'} onClick={() => void go()}>
          {state === 'busy' ? 'Trying' : typeof state === 'object' ? 'Try again' : 'Try it'}
        </button>
        {sent && (
          <a className="chip chip--link" href={txLink(sent)} target="_blank" rel="noreferrer">
            Sent for real, and failed <ArrowUpRight size={16} aria-hidden />
          </a>
        )}
      </div>
      {typeof state === 'object' && (
        <p className={`try__answer ${state.stopped !== honest ? 'is-ok' : 'is-bad'}`} role="status">
          {state.stopped !== honest ? <ShieldCheck size={20} aria-hidden /> : <ShieldX size={20} aria-hidden />}
          {honest && !state.stopped ? 'The contract would take it' : state.answer}
        </p>
      )}
    </div>
  );
}

