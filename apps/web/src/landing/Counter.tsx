import { Reveal } from '../ui/Reveal';

const NUMBERS = [
  { n: '26,914', text: 'merchants worldwide on BTC Map, who chose to take bitcoin', source: 'BTC Map, August 2026', href: 'https://blog.btcmap.org/posts/2026-08/' },
  { n: '1,000,000+', text: 'US sellers for whom Square has switched it on. They get dollars unless they ask for bitcoin', source: 'Yahoo Finance, 2026', href: 'https://finance.yahoo.com/news/square-reaches-1-million-bitcoin-173000780.html' },
];

/** The other side of the counter: what the shop has to do, and how many could already do it. The numbers link to their sources. */
export function Counter() {
  return (
    <section className="counter" id="shops" aria-labelledby="counter-title">
      <picture>
        <source media="(max-width: 700px)" srcSet="/photos/tray-phone.webp" />
        <img src="/photos/tray.webp" srcSet="/photos/tray-960.webp 960w, /photos/tray.webp 1920w" sizes="100vw" alt="A waiter carries a tray of four coffees along a wooden bar" loading="lazy" />
      </picture>
      <div className="wrap">
        <Reveal className="counter__card">
          <h2 id="counter-title">The shop only sees a paid code</h2>
          <p>It keeps its till and never has to hear the word Stellar. These shops can already take Lightning:</p>
          <dl className="counter__numbers">
            {NUMBERS.map((x) => (
              <div key={x.n}>
                <dt>{x.text}</dt>
                <dd className="num">{x.n}</dd>
                <a href={x.href} target="_blank" rel="noreferrer">
                  {x.source}
                </a>
              </div>
            ))}
          </dl>
          <p className="counter__today">Leyden is built for them. Today it runs on test networks, so it cannot pay them yet.</p>
        </Reveal>
      </div>
    </section>
  );
}
