import { ArrowRight, Bot, PlugZap } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Tally } from '../figures/Slate';
import { txLink } from '../lib/config';
import { dollars } from '../lib/format';
import { RECORDED_TAB as TAB } from '../lib/recorded';
import { Reveal } from '../ui/Reveal';

/** For everything that costs less than a transaction. The slate shows a tab that was really kept on the test network. */
export function TabSection() {
  return (
    <section className="tab" id="tab" aria-labelledby="tab-title">
      <div className="wrap tab__grid">
        <Reveal className="tab__copy">
          <h2 id="tab-title">A hundred purchases, two transactions</h2>
          <p>
            A few seconds are fine for a coffee, and too slow for something that costs a cent. So open a tab. You sign for each thing you buy, and the provider pays the shop in under a second. Stellar only sees the tab open and
            close.
          </p>
          <p>
            <b>You do not have to trust the provider.</b> Without the shop&rsquo;s receipt your signature is worth nothing. What you do not spend comes back.
          </p>
          <div className="row">
            <Link className="btn" to="/app/tab">
              Open a tab <ArrowRight size={20} aria-hidden />
            </Link>
          </div>
          <p className="tab__agent">
            <Bot size={24} aria-hidden />
            <span>Made for AI agents, too. The key of a tab is all they need: no account, no coins for fees, and never more than you put on it.</span>
          </p>
          <p className="tab__agent">
            <PlugZap size={24} aria-hidden />
            <span>
              <b>Keep your Lightning app.</b> If it speaks Nostr Wallet Connect, give it a link, and it pays from your dollars on Stellar without knowing it.
            </span>
          </p>
        </Reveal>
        <figure className="slate tab__slate">
          <Tally count={TAB.count} perRow={7} pace={0.022} />
          <dl>
            <div>
              <dt>Lightning payments</dt>
              <dd className="num">{TAB.count}</dd>
            </div>
            <div>
              <dt>Each took</dt>
              <dd className="num">{TAB.middle.toFixed(1)} s</dd>
            </div>
            <div>
              <dt>Together</dt>
              <dd className="num">{dollars(TAB.spent)}</dd>
            </div>
          </dl>
          <figcaption>
            <span>On Stellar:</span>
            <a href={txLink(TAB.openTx)} target="_blank" rel="noreferrer">
              opened
            </a>
            <a href={txLink(TAB.closeTx)} target="_blank" rel="noreferrer">
              settled
            </a>
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
