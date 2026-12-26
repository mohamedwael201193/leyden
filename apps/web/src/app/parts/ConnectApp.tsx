import { ChevronDown, PlugZap, Unplug } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { connect, disconnect, listen, onLine, seeLine } from '../../lib/connect';
import { ago, dollars } from '../../lib/format';
import { linkOf } from '../../lib/nwc';
import { savedTab, TAB_CHANGED } from '../../lib/tab';
import { CopyButton, QrCode } from './Qr';

export const useLine = () => useSyncExternalStore(onLine, seeLine);
const SAYS = { off: 'Not connected', opening: 'Opening the line', on: 'Waiting for the app', lost: 'The line broke. Trying again' };

/** The tab as a wallet for every Lightning app that speaks Nostr Wallet Connect. */
export function ConnectApp() {
  const { connection, state, bills } = useLine();
  const [open, setOpen] = useState(!!connection);
  return (
    <details className="given__only tab-program" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <PlugZap size={20} aria-hidden /> Pay from another Lightning app <ChevronDown size={20} aria-hidden />
      </summary>
      <p>Any app that speaks Nostr Wallet Connect can pay from this tab while Leyden is open here. It needs only a link, and it can spend what is on the tab and never more. On this test network it has to be asked with a Mutinynet or signet invoice.</p>
      {!connection ? (
        <button type="button" className="btn btn--line btn--sm" onClick={connect}>
          Make a link
        </button>
      ) : (
        <div className="pairing">
          <QrCode text={linkOf(connection)} exact label="Link for a Lightning app" className="pairing__qr" />
          <div>
            <p className={`pulse ${state === 'on' ? 'is-ok' : ''}`} role="status">
              <i aria-hidden /> {SAYS[state]}
            </p>
            <div className="row">
              <CopyButton text={linkOf(connection)} label="Copy the link" />
              <button type="button" className="btn btn--line btn--sm" onClick={disconnect}>
                <Unplug size={17} aria-hidden /> Take it back
              </button>
            </div>
            {bills.length > 0 && (
              <ul>
                {bills.slice(0, 4).map((b) => (
                  <li key={b.hash}>
                    <b className="num">{dollars(b.stroops, BigInt(b.stroops) < 10_000_000n ? 4 : 2)}</b> {b.what || 'Lightning payment'}, in {b.seconds.toFixed(1)} s, {ago(b.at)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </details>
  );
}

/** Keeps the line open on every page of the app, and says so. */
export function LineOpen() {
  const { connection, state } = useLine();
  useEffect(() => {
    if (!connection) return;
    // The link is worth nothing without a tab, so it goes when the tab goes.
    const look = () => {
      const tab = savedTab();
      if (!tab || tab.closeTx) disconnect();
      else void listen();
    };
    look();
    addEventListener(TAB_CHANGED, look);
    return () => removeEventListener(TAB_CHANGED, look);
  }, [connection]);
  if (!connection || state !== 'on') return null;
  return (
    <p className="pulse is-ok side__line">
      <PlugZap size={17} aria-hidden /> Another app can pay
    </p>
  );
}
