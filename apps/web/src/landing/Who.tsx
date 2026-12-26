import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Piece, type PieceName } from '../figures/Machine';
import { config } from '../lib/config';
import { Reveal } from '../ui/Reveal';

const PEOPLE: { piece: PieceName; name: string; text: string; to: string | null; act: string }[] = [
  { piece: 'phone', name: 'You save in dollars', text: 'Your money is USDC on Stellar and the café takes Lightning. Scan, approve once, and the shop is paid in about ten seconds.', to: '/app', act: 'Pay a code' },
  { piece: 'jar', name: 'You run an AI agent', text: 'Give it a tab. It buys by the cent from any web service that takes Lightning, and it can never lose more than what is on the tab.', to: '/app/tab', act: 'Open a tab' },
  { piece: 'till', name: 'You sell to people abroad', text: 'Your customer has bitcoin and you need dollars. Type a price, show the code, and close the day in USDC with a list of sales.', to: '/app/shop', act: 'Open a till' },
  { piece: 'library', name: 'You build a wallet', text: 'One library adds paying and receiving. It checks every price and every invoice itself, and never sees a key.', to: null, act: 'Read the library' },
];

/** Who needs this, and the one thing each of them can do now. */
export function Who() {
  return (
    <section className="who" id="who" aria-labelledby="who-title">
      <div className="wrap">
        <Reveal>
          <h2 id="who-title">Four people who need this</h2>
        </Reveal>
        <ul className="who__people">
          {PEOPLE.map(({ piece, name, text, to, act }) => (
            <li key={name}>
              <Piece name={piece} />
              <h3>{name}</h3>
              <p>{text}</p>
              {to ? (
                <Link className="link" to={to}>
                  {act} <ArrowRight size={18} aria-hidden />
                </Link>
              ) : (
                <a className="link" href={`${config.repo}/tree/main/packages/pay`} target="_blank" rel="noreferrer">
                  {act} <ArrowRight size={18} aria-hidden />
                </a>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
