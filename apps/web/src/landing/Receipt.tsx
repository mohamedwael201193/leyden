import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { useMemo, useState } from 'react';

import { Pins } from '../figures/Pins';
import { txLink } from '../lib/config';
import { dollars, short } from '../lib/format';
import { stepOf, useLatest } from '../lib/live';
import { RECORDED } from '../lib/recorded';

const hashOf = (hex: string) => (/^[0-9a-f]{64}$/.test(hex) ? bytesToHex(sha256(hexToBytes(hex))) : '0'.repeat(64));

export function Receipt() {
  const latest = useLatest(20).data?.find((p) => p.state === 'claimed' && stepOf(p, 'shop_paid')?.secret);
  const real = latest ? { secret: stepOf(latest, 'shop_paid')!.secret!, hash: latest.hash, tx: stepOf(latest, 'claimed')?.tx ?? '', stroops: latest.stroops } : RECORDED;
  const [edit, setEdit] = useState<string | null>(null);
  const secret = edit ?? real.secret;
  const tried = useMemo(() => hashOf(secret.toLowerCase()), [secret]);
  const fits = tried === real.hash;
  const spoil = () => {
    const i = Math.floor(Math.random() * 64);
    const next = ((parseInt(real.secret[i]!, 16) + 1 + Math.floor(Math.random() * 14)) % 16).toString(16);
    setEdit(real.secret.slice(0, i) + next + real.secret.slice(i + 1));
  };
  return (
    <section className="proof" id="receipt" aria-labelledby="proof-title">
      <div className="wrap">
        <div className="proof__head">
          <h2 id="proof-title">The receipt proves itself</h2>
          <p>
            This is the real secret from a payment of {dollars(real.stroops)}. Your browser hashes it now. Change one letter and the lock jams.
          </p>
        </div>
        <Pins lock={real.hash} tried={tried} />
        <div className="proof__row">
          <label>
            <span>The shop&rsquo;s secret</span>
            <input value={secret} onChange={(e) => setEdit(e.target.value.trim().slice(0, 64))} spellCheck={false} autoComplete="off" maxLength={64} aria-describedby="proof-answer" />
          </label>
          {edit === null || fits ? (
            <button type="button" className="btn btn--line" onClick={spoil}>
              Change one letter
            </button>
          ) : (
            <button type="button" className="btn" onClick={() => setEdit(null)}>
              Put it back
            </button>
          )}
        </div>
        <p id="proof-answer" className={`proof__answer ${fits ? 'is-ok' : 'is-bad'}`} role="status">
          <b>{fits ? 'It fits. The jar opened.' : 'It does not fit. The jar would stay shut.'}</b>
          {fits && real.tx && (
            <a className="link" href={txLink(real.tx)} target="_blank" rel="noreferrer">
              Transaction {short(real.tx)}
            </a>
          )}
        </p>
      </div>
    </section>
  );
}
