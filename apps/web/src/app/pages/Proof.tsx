import { accountArg, amountArg, billArg, countArg, decodeInvoice, hashArg, timeArg } from '@leyden/pay';
import { Account, Contract, rpc, TransactionBuilder, type xdr } from '@stellar/stellar-sdk';
import { ArrowUpRight, ShieldCheck, ShieldX } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import evidence from '../../../../../docs/evidence.json';
import { config, hasReal, provider, txLink } from '../../lib/config';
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

type Try = { title: string; text: string; /** The same theft, sent to the ledger once. */ sent?: string; /** This one is no theft, and has to be allowed. */ honest?: boolean; run: () => Promise<{ stopped: boolean; answer: string }> };

/** The same thefts, sent once although they could not work (`pnpm demo:attacks`). The ledger keeps them, and `pnpm verify` checks them. */
const sentFor = (call: string, error: number) => evidence.thefts.find((x) => x.at === 'the jar' && x.call === call && x.error === error)?.tx;
const SENT = { letter: sentFor('pay', 41), price: sentFor('pay', 26), guess: sentFor('claim', 6), again: sentFor('claim', 5), refund: sentFor('refund', 5) };

/** Where the source of each contract is. */
const SOURCE: Record<string, string> = { 'the jar': 'jar', 'the tab': 'tab', 'the allowance': 'allowance', 'the price guard': 'price', 'the second key': 'quantum' };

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
          { title: 'Charge a tenth too much', text: 'The contract knows what the shop gets, and asks three price oracles on Stellar what that is worth.', sent: SENT.price, run: () => pay(us, (b) => b, 1.1) },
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
        <p>Five small contracts. None of them has an owner, a fee or a way to change its code.</p>
        <ul className="sources">
          {evidence.contracts.map((c) => (
            <li key={c.address}>
              <b>{c.name.replace(/^the /, '').replace(/^./, (x) => x.toUpperCase())}</b>
              <a className="link" href={`https://stellar.expert/explorer/testnet/contract/${c.address}`} target="_blank" rel="noreferrer">
                On Stellar
              </a>
              <a className="link" href={`${config.repo}/blob/main/contracts/${SOURCE[c.name]}/src/lib.rs`} target="_blank" rel="noreferrer">
                Source
              </a>
              <a className="link" href={`${config.repo}/blob/main/contracts/${SOURCE[c.name]}/src/test.rs`} target="_blank" rel="noreferrer">
                Tests
              </a>
            </li>
          ))}
        </ul>
        <pre className="cmd" tabIndex={0}>
          <code>{`git clone ${config.repo}\ncd leyden && node scripts/judge.mjs`}</code>
        </pre>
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
            Sent to the ledger, and refused <ArrowUpRight size={16} aria-hidden />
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

