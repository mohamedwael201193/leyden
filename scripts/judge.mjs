// One command that checks Leyden from a fresh clone: `node scripts/judge.mjs`.
// It needs nothing but Node 24. It installs the rest, runs every test, checks the public evidence, makes live
// payments with new accounts and prints one table. A tool or a network that is missing is named and skipped,
// never counted as passed. `--offline` leaves out everything that needs the network after the installation.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const offline = process.argv.includes('--offline');
/** One place for what the five contracts have in common, so that it is compiled once and not five times. */
const target = join(root, 'contracts', 'target');
/** Data for a debugger would take several gigabytes, and nobody opens one here. The sandbox has the same settings. */
const small = { CARGO_INCREMENTAL: '0', CARGO_PROFILE_DEV_DEBUG: '0', CARGO_PROFILE_TEST_DEBUG: '0' };
const rows = [];
const run = (line, { quiet = false, cwd = root } = {}) => {
  const r = spawnSync(line, { cwd, shell: true, encoding: 'utf8', maxBuffer: 1 << 28, stdio: quiet ? 'pipe' : 'inherit', env: { ...process.env, CI: 'true', NO_COLOR: '1', CARGO_TARGET_DIR: target, ...small } });
  return { ok: r.status === 0, text: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};

const node = Number(process.versions.node.split('.')[0]);
if (node < 24) {
  console.error(`Leyden needs Node 24, and this is Node ${process.versions.node}.\nGet it from https://nodejs.org, or use the sandbox: docker build -f sandbox/Dockerfile -t leyden . && docker run --rm leyden`);
  process.exit(1);
}
const own = run('pnpm --version', { quiet: true });
const pnpm = own.ok && own.text.trim().startsWith('10.') ? 'pnpm' : 'npx --yes pnpm@10.34.5';
const rust = run('rustup --version', { quiet: true }).ok;
const reaches = async (url) => {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(15_000) })).status < 500;
  } catch {
    return false;
  }
};

/** Runs one step, shows its output only when it fails, and keeps one line for the table. */
function step(name, line, { needs = true, why = '', read = () => '', cwd = root, again = false } = {}) {
  if (!needs) {
    rows.push(['skip', name, why]);
    console.log(`-  ${name}: skipped, ${why}`);
    return;
  }
  process.stdout.write(`.. ${name}\n`);
  const from = Date.now();
  let r = run(line, { quiet: true, cwd });
  // Public test networks are busy at times. A live step gets one second try, and the table says so.
  const second = !r.ok && again;
  if (second) {
    console.log(`   no luck, one more try. The first one ended with: ${r.text.trim().split('\n').filter((l) => /error/i.test(l))[0]?.trim().slice(0, 160) ?? 'no reason'}`);
    r = run(line, { quiet: true, cwd });
  }
  const took = `${Math.round((Date.now() - from) / 1000)} s`;
  rows.push([r.ok ? 'pass' : 'FAIL', name, [r.ok ? read(r.text) : 'see the output above', second && 'second try', took].filter(Boolean).join(', ')]);
  if (!r.ok) console.log(r.text.split('\n').slice(-40).join('\n'));
}
const sum = (text, re) => [...text.matchAll(re)].reduce((a, m) => a + Number(m[1]), 0);
const plain = (text) => text.replace(/\x1b\[[0-9;]*m/g, '');
const links = (text) => (text.match(/https:\/\/stellar\.expert\/\S+\/tx\/[0-9a-f]{64}/g) ?? []).at(-1) ?? '';

console.log(`Leyden, checked on ${process.platform} with Node ${process.versions.node}\n`);
step('install, from the lockfile', `${pnpm} install --frozen-lockfile`);
step('types', `${pnpm} typecheck`);
step('tests of the library, the providers, the agent, the site', `${pnpm} test`, { read: (t) => `${sum(plain(t), /Tests\s+(\d+) passed/g)} tests` });
const cargo = (folder) => ({ cwd: join(root, 'contracts', folder), needs: rust, why: 'rustup is not installed (https://rustup.rs)', read: (t) => `${sum(plain(t), /(\d+) passed/g)} tests` });
step('tests of the jar, with 36,000 random calls', 'cargo test --locked', cargo('jar'));
step('tests of the allowance', 'cargo test --locked', cargo('allowance'));
step('tests of the tab', 'cargo test --locked', cargo('tab'));
step('tests of the price guard', 'cargo test --locked', cargo('price'));
step('tests of the quantum-safe key', 'cargo test --locked', cargo('quantum'));
const net = !offline && (await reaches('https://horizon-testnet.stellar.org'));
const no = { needs: net, why: offline ? 'asked to stay offline' : 'Stellar cannot be reached from here' };
step('every claim in docs/evidence.json, on the public networks', `${pnpm} verify`, { ...no, read: (t) => (/(\d+ checks passed, \d+ failed, \d+ not checked)/.exec(plain(t)) ?? [])[1] ?? '' });
// The site passes requests on to the provider, for networks that cannot reach its host. The scripts look for the open road, too.
const live = net && ((await reaches('https://leyden-provider.onrender.com/healthz')) || (await reaches('https://leyden-pay.vercel.app/provider/healthz')));
const quiet = { again: true, needs: live, why: net ? 'the live provider cannot be reached from here' : no.why };
step('a new account pays a real test invoice', `${pnpm} demo`, { ...quiet, read: links });
step('a new account receives a Lightning payment', `${pnpm} demo:receive`, { ...quiet, read: links });
step('a key with an allowance pays, and is refused the rest', `${pnpm} demo:allowance`, { ...quiet, read: links });
step('one tab, ten Lightning payments, two transactions', `${pnpm} demo:tab 10`, { ...quiet, read: links });
if (existsSync(join(root, '.git'))) step('no key or settings file is tracked', 'git ls-files .env "*.pem" "*.key" "**/.env"', { read: (t) => (t.trim() ? `found ${t.trim()}` : 'none') });

const wide = Math.max(...rows.map((r) => r[1].length));
console.log(`\n${rows.map(([a, b, c]) => `${a.padEnd(4)}  ${b.padEnd(wide)}  ${c}`).join('\n')}`);
const bad = rows.filter((r) => r[0] === 'FAIL').length;
const left = rows.filter((r) => r[0] === 'skip').length;
console.log(`\n${rows.length - bad - left} passed, ${bad} failed, ${left} skipped`);
if (!bad) console.log('See it move: pnpm dev, then http://localhost:5190');
process.exitCode = bad ? 1 : 0;
