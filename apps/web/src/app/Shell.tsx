import { motion } from 'framer-motion';
import { ArrowDownToLine, History, KeyRound, Radio, ScanLine, ShieldCheck, ShieldPlus, Store, Tally5 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';

import { syncClock } from '../lib/clock';
import { useStatus } from '../lib/live';
import { real } from '../lib/real';
import { Logo } from '../ui/Logo';
import './app.css';
import './parts.css';
import { Purse } from './parts/Account';
import { LineOpen } from './parts/ConnectApp';
import { InTheJar } from './parts/InTheJar';
import { Welcome } from './pages/Welcome';
import { useWallet } from './wallet';

type Place = { to: string; label: string; /** For the narrow bar of a phone. */ short?: string; title: string; icon: typeof ScanLine; end: boolean; /** The bar of a phone has room for six. The others stand below the page there. */ below?: boolean };
const PLACES: Place[] = [
  { to: '/app', label: 'Pay', title: 'Pay a code', icon: ScanLine, end: true },
  { to: '/app/tab', label: 'Tab', title: 'Buy by the cent', icon: Tally5, end: false },
  { to: '/app/receive', label: 'Receive', title: 'Receive dollars', icon: ArrowDownToLine, end: false },
  { to: '/app/payments', label: 'Payments', short: 'Paid', title: 'Payments', icon: History, end: false },
  { to: '/app/shop', label: 'Shop', title: 'Your till', icon: Store, end: false },
  { to: '/app/allowance', label: 'Allowance', title: 'Give an allowance', icon: KeyRound, end: false, below: true },
  { to: '/app/keys', label: 'Two keys', title: 'Two keys, one touch', icon: ShieldPlus, end: false, below: true },
  { to: '/app/provider', label: 'Provider', title: 'Provider, live', icon: Radio, end: false, below: true },
  { to: '/app/proof', label: 'Proof', title: 'Check it yourself', icon: ShieldCheck, end: false },
];

export function Shell() {
  const { pathname } = useLocation();
  const here = [...PLACES].reverse().find((p) => (p.end ? pathname === p.to : pathname.startsWith(p.to))) ?? PLACES[0]!;
  const status = useStatus();
  const { address } = useWallet();
  /** Somebody has just opened a wallet on the first page, and its last picture is still playing. */
  const [arriving, setArriving] = useState(false);
  const welcome = pathname === '/app' && (!address || arriving);
  useEffect(() => {
    void syncClock();
  }, []);
  useEffect(() => {
    document.title = `${welcome ? 'Open your account' : here.title} | Leyden`;
    scrollTo(0, 0);
  }, [here.title, pathname, welcome]);
  if (welcome) return <Welcome onStay={() => setArriving(true)} onIn={() => setArriving(false)} />;
  const ready = status.data?.ready;
  // Everything else in the app is test money. This one page is not, so nothing around it may say otherwise.
  const main = pathname === '/app/real' && real.money === 'real';
  const network = <p className="on-main">Main network</p>;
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
          {main ? (
            network
          ) : (
            <>
              <p className={`pulse ${ready ? 'is-ok' : status.isLoading ? '' : 'is-bad'}`} role="status">
                <i aria-hidden />
                {ready ? 'Provider is ready' : status.isLoading ? 'Asking the provider' : (status.data?.reason ?? 'Provider is not answering')}
              </p>
              <LineOpen />
              <Purse />
            </>
          )}
          <Link to="/" className="link">
            Back to site
          </Link>
        </div>
      </aside>
      <header className="top">
        <Link to="/" aria-label="Leyden, back to the site">
          <Logo size={30} />
        </Link>
        {main ? network : <Purse small />}
      </header>
      <main id="work" className="work">
        <InTheJar />
        <Outlet />
        <nav className="also" aria-label="More of the app">
          {PLACES.filter((p) => p.below && p !== here).map(({ to, label, icon: Icon }) => (
            <Link key={to} to={to}>
              <Icon size={19} aria-hidden /> {label}
            </Link>
          ))}
        </nav>
      </main>
      <nav className="bottom" aria-label="App">
        {PLACES.filter((p) => !p.below).map(({ to, label, short, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end}>
            <Icon size={22} aria-hidden />
            <span>{short ?? label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
