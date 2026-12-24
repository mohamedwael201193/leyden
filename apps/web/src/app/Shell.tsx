import { motion } from 'framer-motion';
import { ArrowDownToLine, Coins, History, Radio, ScanLine, ShieldCheck, Store } from 'lucide-react';
import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';

import { syncClock } from '../lib/clock';
import { short } from '../lib/format';
import { useStatus } from '../lib/live';
import { Logo } from '../ui/Logo';
import './app.css';
import { useWallet } from './wallet';

const PLACES = [
  { to: '/app', label: 'Pay', title: 'Pay a code', icon: ScanLine, end: true },
  { to: '/app/receive', label: 'Receive', title: 'Receive dollars', icon: ArrowDownToLine, end: false },
  { to: '/app/payments', label: 'Payments', title: 'Payments', icon: History, end: false },
  { to: '/app/shop', label: 'Shop', title: 'Shop screen', icon: Store, end: false },
  { to: '/app/provider', label: 'Provider', title: 'Provider, live', icon: Radio, end: false },
  { to: '/app/proof', label: 'Proof', title: 'Check it yourself', icon: ShieldCheck, end: false },
];

export function Shell() {
  const { pathname } = useLocation();
  const here = [...PLACES].reverse().find((p) => (p.end ? pathname === p.to : pathname.startsWith(p.to))) ?? PLACES[0]!;
  const status = useStatus();
  useEffect(() => {
    void syncClock();
  }, []);
  useEffect(() => {
    document.title = `${here.title} | Leyden`;
    scrollTo(0, 0);
  }, [here.title, pathname]);
  const ready = status.data?.ready;
  return (
    <div className="shell">
      <a className="skip" href="#work">
        Skip to the work area
      </a>
      <aside className="side">
        <Link to="/" className="side__brand" aria-label="Leyden, back to the site">
          <Logo />
        </Link>
        <nav aria-label="App">
          {PLACES.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end}>
              {({ isActive }) => (
                <>
                  {isActive && <motion.span layoutId="here" className="side__here" transition={{ type: 'spring', stiffness: 520, damping: 42 }} />}
                  <Icon size={21} aria-hidden />
                  <span>{label}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="side__foot">
          <p className={`pulse ${ready ? 'is-ok' : status.isLoading ? '' : 'is-bad'}`} role="status">
            <i aria-hidden />
            {ready ? 'Provider is ready' : status.isLoading ? 'Asking the provider' : (status.data?.reason ?? 'Provider is not answering')}
          </p>
          <Purse />
          <Link to="/" className="link">
            Back to site
          </Link>
        </div>
      </aside>
      <header className="top">
        <Link to="/" aria-label="Leyden, back to the site">
          <Logo size={30} />
        </Link>
        <Purse small />
      </header>
      <main id="work" className="work">
        <Outlet />
      </main>
      <nav className="bottom" aria-label="App">
        {PLACES.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end}>
            <Icon size={22} aria-hidden />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

function Purse({ small = false }: { small?: boolean }) {
  const w = useWallet();
  if (!w.address) return small ? <span className="purse is-small">Test network</span> : null;
  const amount = w.balance?.usdc;
  return (
    <div className={`purse ${small ? 'is-small' : ''}`}>
      <img src="/logos/usdc.svg" alt="" width="30" height="30" />
      <div>
        <b className="num">{amount === null || amount === undefined ? (w.balance ? '$0.00' : '…') : `$${amount.toFixed(2)}`}</b>
        {!small && <span>{w.kind === 'test' ? 'Test wallet' : short(w.address, 4, 4)}</span>}
      </div>
      {!small && (
        <button
          type="button"
          onClick={() => {
            if (w.kind !== 'test' || confirm('Remove this test wallet? Its key lives only in this browser, so its test dollars stay behind.')) w.forget();
          }}
          aria-label="Disconnect this wallet"
        >
          <Coins size={18} aria-hidden /> Change
        </button>
      )}
    </div>
  );
}
