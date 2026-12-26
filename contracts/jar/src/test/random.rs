//! Thousands of random calls in random order, checked against a tiny model of what the jar promises.
//! The numbers come from a fixed seed, so a failure repeats exactly.
extern crate std;
use crate::*;
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, Env,
};
use std::vec::Vec;

struct Dice(u64);
impl Dice {
    fn roll(&mut self, sides: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % sides
    }
}

/// What the test expects of one hash.
#[derive(Clone)]
struct Expect {
    payer: usize,
    payee: usize,
    amount: i128,
    accept_by: u64,
    refund_at: u64,
    state: State,
}

const PEOPLE: usize = 4;
const HASHES: usize = 5;
/// $1,000 with USDC's seven decimals.
const START: i128 = 10_000_000_000;

fn play(seed: u64, calls: usize) -> [usize; 4] {
    let mut dice = Dice(seed);
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    let mut now = 1_798_000_000;
    env.ledger().set_timestamp(now);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let usdc = TokenClient::new(&env, &sac.address());
    let people: Vec<Address> = (0..PEOPLE).map(|_| Address::generate(&env)).collect();
    for p in &people {
        StellarAssetClient::new(&env, &sac.address()).mint(p, &START);
    }
    let jar = JarClient::new(&env, &env.register(Jar, ()));
    let secrets: Vec<BytesN<32>> = (0..HASHES)
        .map(|i| BytesN::from_array(&env, &[i as u8 + 1; 32]))
        .collect();
    let hashes: Vec<BytesN<32>> = secrets
        .iter()
        .map(|s| env.crypto().sha256(&s.clone().into()).to_bytes())
        .collect();

    let mut model: Vec<Option<Expect>> = std::vec![None; HASHES];
    let mut wallets = [START; PEOPLE];
    let mut done = [0; 4]; // locks, claims, give backs, refunds that went through

    for _ in 0..calls {
        let i = dice.roll(HASHES as u64) as usize;
        let (hash, seen) = (&hashes[i], model[i].clone());
        let open = seen
            .as_ref()
            .is_some_and(|l| matches!(l.state, State::Waiting | State::Accepted));
        // The one deadline that counts now: before it only the payee can win, from it on only the payer.
        let deadline = seen.as_ref().map_or(0, |l| {
            if l.state == State::Accepted {
                l.refund_at
            } else {
                l.accept_by
            }
        });
        match dice.roll(7) {
            0 | 1 => {
                let (payer, payee) = (
                    dice.roll(PEOPLE as u64) as usize,
                    dice.roll(PEOPLE as u64) as usize,
                );
                let amount = dice.roll(600_000_000) as i128 - 10_000_000;
                let accept_by = now + dice.roll(4_000);
                let refund_at = accept_by + dice.roll(8 * 86_400);
                let fine = amount > 0
                    && accept_by >= now + MIN_ACCEPT
                    && accept_by <= now + MAX_ACCEPT
                    && refund_at > accept_by
                    && refund_at <= now + MAX_LOCK
                    && seen.is_none()
                    && wallets[payer] >= amount;
                let went = jar
                    .try_lock(
                        &people[payer],
                        &people[payee],
                        &usdc.address,
                        &amount,
                        hash,
                        &accept_by,
                        &refund_at,
                    )
                    .is_ok();
                assert_eq!(went, fine, "lock");
                if went {
                    wallets[payer] -= amount;
                    model[i] = Some(Expect {
                        payer,
                        payee,
                        amount,
                        accept_by,
                        refund_at,
                        state: State::Waiting,
                    });
                    done[0] += 1;
                }
            }
            2 => {
                let fine =
                    seen.as_ref().is_some_and(|l| l.state == State::Waiting) && now < deadline;
                assert_eq!(jar.try_accept(hash).is_ok(), fine, "accept");
                if fine {
                    model[i].as_mut().unwrap().state = State::Accepted;
                }
            }
            3 => {
                let fine = open && now < deadline;
                assert_eq!(jar.try_claim(&secrets[i]).is_ok(), fine, "claim");
                if fine {
                    let l = model[i].as_mut().unwrap();
                    l.state = State::Paid;
                    wallets[l.payee] += l.amount;
                    done[1] += 1;
                }
            }
            4 if dice.roll(3) == 0 => {
                assert_eq!(jar.try_give_back(hash).is_ok(), open, "give back");
                if open {
                    let l = model[i].as_mut().unwrap();
                    l.state = State::Returned;
                    wallets[l.payer] += l.amount;
                    done[2] += 1;
                }
            }
            5 => {
                let fine = open && now >= deadline;
                assert_eq!(jar.try_refund(hash).is_ok(), fine, "refund");
                if fine {
                    let l = model[i].as_mut().unwrap();
                    l.state = State::Returned;
                    wallets[l.payer] += l.amount;
                    done[3] += 1;
                }
            }
            _ => {
                // Small steps most of the time, and sometimes right onto a deadline or one second before it.
                now = match dice.roll(4) {
                    0 if open && deadline > now => deadline - dice.roll(2),
                    1 => now + dice.roll(90_000),
                    _ => now + dice.roll(60),
                };
                env.ledger().set_timestamp(now);
            }
        }
        // After every call: each person has what the model says, and the jar holds exactly the open locks.
        for (p, mine) in people.iter().zip(wallets) {
            assert_eq!(usdc.balance(p), mine);
        }
        let inside: i128 = model
            .iter()
            .flatten()
            .filter(|l| matches!(l.state, State::Waiting | State::Accepted))
            .map(|l| l.amount)
            .sum();
        assert_eq!(usdc.balance(&jar.address), inside);
        for (hash, l) in hashes.iter().zip(&model) {
            assert_eq!(jar.get(hash).map(|x| x.state), l.as_ref().map(|x| x.state));
        }
    }
    done
}

#[test]
fn random_calls_never_create_lose_or_pay_out_dollars_twice() {
    let mut total = [0; 4];
    for seed in 1..=60 {
        for (sum, n) in total
            .iter_mut()
            .zip(play(0x9E37_79B9_7F4A_7C15_u64.wrapping_mul(seed), 60))
        {
            *sum += n;
        }
    }
    // The dice must really reach every way out, or the test proves little.
    assert!(
        total.iter().all(|n| *n >= 20),
        "too few of something happened: {total:?}"
    );
}
