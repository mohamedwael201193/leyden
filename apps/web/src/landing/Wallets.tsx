import { useState } from 'react';

import { config } from '../lib/config';

const CODE = `import { decodeInvoice, checkQuote } from '@leyden/pay';

const invoice = decodeInvoice(scannedCode);        // read it yourself
const quote   = await provider.quote(scannedCode); // ask for a price
const check   = checkQuote(invoice, quote, marketPrice);
if (!check.ok) return show(check.problems);

const { xdr } = await jar.buildLock(wallet.address, quote, scannedCode);
await jar.sendLock(await wallet.sign(xdr));        // one signature

for await (const payment of provider.follow(quote.hash)) show(payment);`;

const WORDS = /('[^']*')|(\/\/.*$)|\b(import|from|const|await|if|return|for|of)\b/gm;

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

export function Wallets() {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(CODE);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  return (
    <section className="wallets" id="wallets" aria-labelledby="wallets-title">
      <div className="wrap wallets__grid">
        <div>
          <h2 id="wallets-title">Put it inside your own wallet</h2>
          <p>The library reads the invoice, checks the price against the market and never sees a key. It lives in our repository and is not on npm yet.</p>
          <a className="btn" href={`${config.repo}/tree/main/packages/pay`} target="_blank" rel="noreferrer">
            Read the library
          </a>
        </div>
        <div className="code">
          <button type="button" onClick={copy}>
            {copied ? 'Copied' : 'Copy'}
          </button>
          <pre tabIndex={0} aria-label="Code that pays an invoice">
            <code>
              <Paint code={CODE} />
            </code>
          </pre>
        </div>
      </div>
    </section>
  );
}
