import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Piece, type PieceName } from '../figures/Machine';
import { config } from '../lib/config';
import { Count } from '../ui/Count';
import { Reveal } from '../ui/Reveal';

const NUMBERS = [
  { to: 1_000_000, plus: true, text: 'US sellers on Square can take bitcoin over Lightning', source: 'Yahoo Finance, 2026', href: 'https://finance.yahoo.com/news/square-reaches-1-million-bitcoin-173000780.html' },
  { to: 26_914, plus: false, text: 'merchants on BTC Map take bitcoin, worldwide', source: 'BTC Map, August 2026', href: 'https://blog.btcmap.org/posts/2026-08/' },
];

const PEOPLE: { piece: PieceName; name: string; text: string; to: string | null; act: string }[] = [
  { piece: 'phone', name: 'You save in dollars', text: 'Your money is USDC on Stellar and the café takes Lightning. Scan, approve once, and the shop is paid in about ten seconds.', to: '/app', act: 'Pay a code' },
  { piece: 'till', name: 'You sell to people abroad', text: 'Your customer has bitcoin and you need dollars. Type a price, show the code, and close the day in USDC with a list of sales.', to: '/app/shop', act: 'Open a till' },
  { piece: 'jar', name: 'You run an AI agent', text: 'Give it an allowance for bills, or a tab for a hundred small things. It pays any web service that takes Lightning, and a contract on Stellar keeps the limit.', to: '/app/allowance', act: 'Give an allowance' },
  { piece: 'library', name: 'You build a wallet', text: 'One library adds paying and receiving. It checks every price and every invoice itself, and never sees a key.', to: null, act: 'Read the library' },
];

/** Who needs this, with numbers that link to where they come from. */
export function Who() {
  return (
    <section className="who" id="who" aria-labelledby="who-title">
      <div className="wrap">
        <Reveal className="who__top">
          <div>
            <h2 id="who-title">Shops already take bitcoin</h2>
            <p>These are the tills Leyden is built for. Today it runs on test networks, so it cannot pay them yet.</p>
          </div>
          <dl className="who__numbers">
            {NUMBERS.map((n) => (
              <div key={n.text}>
                <dt>{n.text}</dt>
                <dd>
                  <Count to={n.to} format={(v) => Math.round(v).toLocaleString('en-US')} />
                  {n.plus && '+'}
                </dd>
                <a href={n.href} target="_blank" rel="noreferrer">
                  {n.source}
                </a>
              </div>
            ))}
          </dl>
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
