//! Thousands of random calls in random order, checked against a small model of what the jar promises. After every single
//! call the model and the ledger have to agree about every cent. The numbers come from a fixed seed, so a failure repeats.
extern crate std;
use super::{bills, Oracle, T0};
use crate::*;
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger},
    token::{StellarAssetClient, TokenClient},
};
use std::vec::Vec as List;

struct Dice(u64);
impl Dice {
    fn roll(&mut self, sides: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % sides
    }
}

/// What the test expects of one lock.
#[derive(Clone)]
struct Expect {
    payee: usize,
    amount: i128,
    accept_by: u64,
    refund_at: u64,
    state: State,
    bill: bool,
}

const PEOPLE: usize = 4;
const HASHES: usize = 4;
/// $1,000 with seven decimals.
const START: i128 = 10_000_000_000;

fn play(seed: u64, calls: usize) -> [usize; 8] {
    let mut dice = Dice(seed);
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    let mut now = T0;
    env.ledger().set_timestamp(now);
    let sac = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let usdc = TokenClient::new(&env, &sac);
    let people: List<Address> = (0..PEOPLE).map(|_| Address::generate(&env)).collect();
    for p in &people {
        StellarAssetClient::new(&env, &sac).mint(p, &START);
    }
    let jar = JarClient::new(
        &env,
        &env.register(
            Jar,
            (sac.clone(), Bitcoin::Signet, env.register(Oracle, ())),
        ),
    );
    let secrets: List<BytesN<32>> = (0..HASHES)
        .map(|i| BytesN::from_array(&env, &[i as u8 + 1; 32]))
        .collect();
    let hashes: List<BytesN<32>> = secrets
        .iter()
        .map(|s| env.crypto().sha256(&s.clone().into()).to_bytes())
        .collect();
    let texts: List<Bytes> = hashes
        .iter()
        .map(|h| {
            Bytes::from_slice(
                &env,
                bills::sign(3, h.to_array(), 1_000, T0, 90 * 86_400).as_bytes(),
            )
        })
        .collect();

    let node = jar.read(&texts[0]).node;

    // locks[hash][payer], the paid bills, the bonds (all, tied), the wallets.
    let mut locks: List<List<Option<Expect>>> = std::vec![std::vec![None; PEOPLE]; HASHES];
    let mut paid = [false; HASHES];
    let mut bonds = [(0i128, 0i128); PEOPLE];
    let mut listed = [true; PEOPLE];
    let mut wallets = [START; PEOPLE];
    // Paid in, promises, claims, give backs, refunds, broken promises, let go, left the list.
    let mut done = [0; 8];

    for (i, p) in people.iter().enumerate() {
        jar.open(
            p,
            &String::from_str(&env, "https://p.example"),
            &500_000_000,
        );
        wallets[i] -= 500_000_000;
        bonds[i].0 += 500_000_000;
    }

    for step in 0..calls {
        now += dice.roll(60);
        if dice.roll(12) == 0 {
            now += dice.roll(3 * 86_400);
        }
        env.ledger().set_timestamp(now);
        let (mut h, mut who, other) = (
            dice.roll(HASHES as u64) as usize,
            dice.roll(4) as usize,
            dice.roll(4) as usize,
        );
        // Most calls are about a lock that is there and open, or little would happen.
        let open: List<(usize, usize)> = (0..HASHES * PEOPLE)
            .map(|n| (n / PEOPLE, n % PEOPLE))
            .filter(|(h, w)| {
                locks[*h][*w]
                    .as_ref()
                    .is_some_and(|l| !matches!(l.state, State::Paid | State::Returned))
            })
            .collect();
        if dice.roll(3) > 0 && !open.is_empty() {
            (h, who) = open[dice.roll(open.len() as u64) as usize];
        }
        let amount = dice.roll(900_000_000) as i128 - 1_000;
        let (hash, a, b) = (&hashes[h], &people[who], &people[other]);
        let promise = |n: i128| (n / 10).max(1);
        let l = locks[h][who].clone();
        match dice.roll(11) {
            0..=2 => {
                let is_bill = dice.roll(3) > 0;
                let (accept_by, refund_at) =
                    (now + 20 + dice.roll(500), now + dice.roll(8 * 86_400));
                let went = if is_bill {
                    jar.try_pay(a, b, &amount, &texts[h], &accept_by, &refund_at, &0)
                        .is_ok()
                } else {
                    jar.try_hold(a, b, &amount, hash, &accept_by).is_ok()
                };
                let refund_at = if is_bill { refund_at } else { accept_by + 1 };
                let should = amount > 0
                    && amount <= wallets[who]
                    && accept_by >= now + MIN_ACCEPT
                    && accept_by <= now + MAX_ACCEPT
                    && refund_at > accept_by
                    && refund_at <= now + MAX_LOCK
                    && l.as_ref()
                        .is_none_or(|l| l.state == State::Returned && l.bill && is_bill)
                    && !(is_bill
                        && (paid[h]
                            || !listed[other]
                            || bonds[other].1 + promise(amount) + LEAST_BOND > bonds[other].0));
                assert_eq!(went, should, "step {step}: pay {is_bill}");
                if went {
                    wallets[who] -= amount;
                    locks[h][who] = Some(Expect {
                        payee: other,
                        amount,
                        accept_by,
                        refund_at,
                        state: State::Waiting,
                        bill: is_bill,
                    });
                    done[0] += 1;
                }
            }
            3 | 4 => {
                // Now and then the provider has seen something else.
                let (seen, until) = l.as_ref().map_or((1, 1), |l| (l.amount, l.refund_at));
                let wrong = dice.roll(10);
                let (seen, until) = (seen + (wrong == 0) as i128, until + (wrong == 1) as u64);
                let went = jar.try_accept(hash, a, &seen, &until).is_ok();
                let should = l.as_ref().is_some_and(|l| {
                    let (all, tied) = bonds[l.payee];
                    l.bill
                        && wrong > 1
                        && l.state == State::Waiting
                        && now < l.accept_by
                        && !paid[h]
                        && listed[l.payee]
                        && tied + promise(l.amount) + LEAST_BOND <= all
                });
                assert_eq!(went, should, "step {step}: accept");
                if went {
                    let l = locks[h][who].as_mut().unwrap();
                    l.state = State::Accepted;
                    bonds[l.payee].1 += promise(l.amount);

                    done[1] += 1;
                }
            }
            5 => {
                // Sometimes the secret of another bill.
                let s = if dice.roll(4) == 0 {
                    dice.roll(HASHES as u64) as usize
                } else {
                    h
                };
                let l = locks[s][who].clone();
                let went = jar.try_claim(a, &secrets[s]).is_ok();
                let should = l.as_ref().is_some_and(|l| match (l.bill, l.state) {
                    (true, State::Accepted) => now < l.refund_at,
                    (false, State::Waiting) => now < l.accept_by,
                    _ => false,
                });
                assert_eq!(went, should, "step {step}: claim");
                if went {
                    let l = locks[s][who].as_mut().unwrap();
                    l.state = State::Paid;
                    wallets[l.payee] += l.amount;
                    if l.bill {
                        paid[s] = true;
                        bonds[l.payee].1 -= promise(l.amount);
                    }
                    done[2] += 1;
                }
            }
            6 | 9 => {
                let release = dice.roll(2) == 0;
                let went = if release {
                    jar.try_release(hash, a).is_ok()
                } else {
                    jar.try_give_back(hash, a).is_ok()
                };
                let should = l
                    .as_ref()
                    .is_some_and(|l| l.bill && matches!(l.state, State::Waiting | State::Accepted));
                assert_eq!(went, should, "step {step}: give back");
                if went {
                    let l = locks[h][who].as_mut().unwrap();
                    if l.state == State::Accepted {
                        let s = promise(l.amount);
                        bonds[l.payee].1 -= s;
                        // Too late, so the promise was broken.
                        if now >= l.refund_at {
                            bonds[l.payee].0 -= s;
                            l.amount += s;
                            done[5] += 1;
                        }
                    }
                    if release {
                        l.state = State::Owed;
                        done[6] += 1;
                    } else {
                        l.state = State::Returned;
                        wallets[who] += l.amount;
                        done[3] += 1;
                    }
                }
            }
            7 => {
                let went = jar.try_refund(hash, a).is_ok();
                let should = l.as_ref().is_some_and(|l| match l.state {
                    State::Owed => true,
                    State::Waiting => now >= l.accept_by || (l.bill && paid[h]),
                    State::Accepted => now >= l.refund_at,
                    _ => false,
                });
                assert_eq!(went, should, "step {step}: refund");
                if went {
                    let l = locks[h][who].as_mut().unwrap();
                    wallets[who] += l.amount;
                    if l.state == State::Accepted {
                        let s = promise(l.amount);
                        wallets[who] += s;
                        bonds[l.payee].0 -= s;
                        bonds[l.payee].1 -= s;

                        done[5] += 1;
                    }
                    l.state = State::Returned;
                    done[4] += 1;
                }
            }
            10 if dice.roll(3) == 0 => {
                let went = jar.try_leave(a).is_ok();
                assert_eq!(went, listed[who] && bonds[who].1 == 0, "step {step}: leave");
                if went {
                    wallets[who] += bonds[who].0;
                    bonds[who] = (0, 0);
                    listed[who] = false;
                    done[7] += 1;
                }
            }
            _ => {
                let n = dice.roll(60_000_000) as i128;
                if !listed[who] || dice.roll(2) == 0 {
                    let went = n <= wallets[who]
                        && jar
                            .try_open(a, &String::from_str(&env, "https://p.example"), &n)
                            .is_ok();
                    assert_eq!(
                        went,
                        n <= wallets[who] && (listed[who] || n >= LEAST_BOND),
                        "step {step}: open"
                    );
                    if went {
                        listed[who] = true;
                        wallets[who] -= n;
                        bonds[who].0 += n;
                    }
                } else {
                    let went = jar.try_unbond(a, &n).is_ok();
                    assert_eq!(
                        went,
                        n > 0 && n <= bonds[who].0 - bonds[who].1 - LEAST_BOND,
                        "step {step}: unbond"
                    );
                    if went {
                        wallets[who] += n;
                        bonds[who].0 -= n;
                    }
                }
            }
        }

        // Nobody has a cent too much or too little, and the jar holds exactly what it owes.
        let open: i128 = locks
            .iter()
            .flatten()
            .flatten()
            .filter(|l| !matches!(l.state, State::Paid | State::Returned))
            .map(|l| l.amount)
            .sum();
        let bonded: i128 = bonds.iter().map(|b| b.0).sum();
        assert_eq!(
            usdc.balance(&jar.address),
            open + bonded,
            "step {step}: the jar"
        );
        for i in 0..PEOPLE {
            assert_eq!(
                usdc.balance(&people[i]),
                wallets[i],
                "step {step}: wallet {i}"
            );
            assert!(
                bonds[i].1 >= 0 && bonds[i].1 <= bonds[i].0,
                "step {step}: bond {i}"
            );
        }
        // The list holds exactly the providers that are there, each one once and in its place.
        let list = jar.providers(&0, &50);
        assert_eq!(list.len() as usize, listed.iter().filter(|l| **l).count());
        for (n, (who, p)) in list.iter().enumerate() {
            let i = people.iter().position(|a| *a == who).unwrap();
            assert!(listed[i] && p.place == n as u32, "step {step}: list {n}");
            assert_eq!((p.bond, p.tied), bonds[i], "step {step}: provider {i}");
        }
        // There is a receipt exactly when a bill was paid.
        for h in 0..HASHES {
            assert_eq!(
                jar.receipt(&hashes[h], &node).is_some(),
                paid[h],
                "step {step}: receipt {h}"
            );
        }
    }
    done
}

/// Many short lives and not one long one, because a bill that is paid stays paid.
fn lives(seeds: core::ops::Range<u64>) {
    let mut all = [0; 8];
    for seed in seeds {
        for (sum, n) in all.iter_mut().zip(play(seed * 7_919, 60)) {
            *sum += n;
        }
    }
    // Every way through the contract was really taken.
    assert!(all.iter().all(|n| *n >= 5), "{all:?}");
}

// In four parts, so that they run side by side.
#[test]
fn no_order_of_calls_makes_or_loses_a_cent_1() {
    lives(1..151);
}
#[test]
fn no_order_of_calls_makes_or_loses_a_cent_2() {
    lives(151..301);
}
#[test]
fn no_order_of_calls_makes_or_loses_a_cent_3() {
    lives(301..451);
}
#[test]
fn no_order_of_calls_makes_or_loses_a_cent_4() {
    lives(451..601);
}
