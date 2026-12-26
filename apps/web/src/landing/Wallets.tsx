import { useEffect, useRef, useState } from 'react';

import { config } from '../lib/config';

const PAGE = `<script src="https://leyden-pay.vercel.app/button.js"></script>

<leyden-pay code="refund@lnurl.mutinynet.com" dollars="1">
</leyden-pay>

<script>
  addEventListener('paid', (e) => {
    const { hash, secret } = e.detail;  // sha256(secret) = hash
    show(secret);                       // the receipt, checked
  });
</script>`;
const WALLET = `import { decodeInvoice, checkQuote } from '@leyden/pay';

const invoice = decodeInvoice(scannedCode);        // read it yourself
const quote   = await provider.quote(scannedCode); // ask for a price
const check   = checkQuote(invoice, quote, marketPrice);
if (!check.ok) return show(check.problems);

const { xdr } = await jar.buildLock(wallet.address, quote, scannedCode);
await jar.sendLock(await wallet.sign(xdr));        // one signature

for await (const payment of provider.follow(quote.hash)) show(payment);`;
const WAYS = { page: { name: 'On your page', code: PAGE }, wallet: { name: 'In your wallet', code: WALLET } } as const;
type Way = keyof typeof WAYS;

const WORDS = /('[^']*'|"[^"]*")|(\/\/ .*$)|(<\/?[a-z-]+|>)|\b(import|from|const|await|if|return|for|of)\b/gm;

function Paint({ code }: { code: string }) {
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of code.matchAll(WORDS)) {
    out.push(code.slice(last, m.index));
    out.push(
      <span key={m.index} className={m[1] ? 'is-text' : m[2] ? 'is-note' : 'is-word'}>
        {m[0]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  out.push(code.slice(last));
  return <>{out}</>;
}

/** The button itself, as any other page would have it. It pays a public address on the test network that is not ours. */
function LiveButton() {
  const box = useRef<HTMLDivElement>(null);
  const [secret, setSecret] = useState<string | null>(null);
  useEffect(() => {
    if (!document.querySelector('script[data-leyden]')) {
      const s = document.createElement('script');
      s.src = '/button.js';
      s.dataset.leyden = '';
      document.head.append(s);
    }
    const button = document.createElement('leyden-pay');
    button.setAttribute('code', 'refund@lnurl.mutinynet.com');
    button.setAttribute('dollars', '1');
    const paid = (e: Event) => setSecret((e as CustomEvent<{ secret: string }>).detail.secret);
    button.addEventListener('paid', paid);
    box.current?.replaceChildren(button);
    return () => button.removeEventListener('paid', paid);
  }, []);
  return (
    <div className="wallets__try">
      <div ref={box} />
      <p role="status">{secret ? <>This page has the receipt: <span className="mono">{secret.slice(0, 10)}…</span></> : 'This one is real. It pays $1 of test money.'}</p>
    </div>
  );
}

export function Wallets() {
  const [way, setWay] = useState<Way>('page');
  const [copied, setCopied] = useState(false);
  const { code } = WAYS[way];
  const copy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  return (
    <section className="wallets" id="wallets" aria-labelledby="wallets-title">
      <div className="wrap wallets__grid">
        <div>
          <h2 id="wallets-title">Put it on your page, or in your wallet</h2>
          {way === 'page' ? (
            <>
              <p>Two lines, with the Lightning address that you already have. No account, no key and no server. Your page gets the receipt and checks it by itself.</p>
              <LiveButton />
            </>
          ) : (
            <>
              <p>The library reads the invoice, checks the price against the market and never sees a key. It lives in our repository and is not on npm yet.</p>
              <a className="btn" href={`${config.repo}/tree/main/packages/pay`} target="_blank" rel="noreferrer">
                Read the library
              </a>
            </>
          )}
        </div>
        <div className="code">
          <div className="code__ways" role="tablist" aria-label="Where to put it">
            {(Object.keys(WAYS) as Way[]).map((w) => (
              <button key={w} type="button" role="tab" aria-selected={w === way} onClick={() => setWay(w)}>
                {WAYS[w].name}
              </button>
            ))}
          </div>
          <button type="button" className="code__copy" onClick={copy}>
            {copied ? 'Copied' : 'Copy'}
          </button>
          <pre tabIndex={0} aria-label={way === 'page' ? 'Code for a web page' : 'Code that pays an invoice'}>
            <code>
              <Paint code={code} />
            </code>
          </pre>
        </div>
      </div>
    </section>
  );
}
