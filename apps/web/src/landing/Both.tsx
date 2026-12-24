import { ArrowRight, Lock, Wallet, Zap } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Reveal } from '../ui/Reveal';

const LEGS = [
  { icon: Zap, name: 'Any Lightning wallet', text: 'pays your code' },
  { icon: Lock, name: 'The jar', text: 'gets your dollars, under your hash' },
  { icon: Wallet, name: 'Your wallet', text: 'opens it with your secret' },
];

/** The same jar, the other way round. */
export function Both() {
  return (
    <section className="both" id="receive" aria-labelledby="both-title">
      <div className="wrap both__grid">
        <Reveal className="both__copy">
          <h2 id="both-title">Get paid back the same way</h2>
          <p>Show a Lightning code, and the payment lands in your Stellar wallet as dollars. Your browser keeps the secret. The provider can take the Lightning payment only after your claim makes that secret public.</p>
          <Link className="btn" to="/app/receive">
            Receive dollars <ArrowRight size={20} aria-hidden />
          </Link>
        </Reveal>
        <ol className="both__legs" aria-label="How receiving works">
          {LEGS.map(({ icon: Icon, name, text }, i) => (
            <li key={name} style={{ animationDelay: `${i * 0.9}s` }}>
              <span className="both__icon" aria-hidden>
                <Icon size={30} strokeWidth={2.2} />
              </span>
              <span>
                <strong>{name}</strong>
                {text}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
