extern crate std;
mod bills;
mod random;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, Env, IntoVal,
};

const T0: u64 = 1_798_000_000;
const TEN: i128 = 10_0000000;

struct World {
    env: Env,
    jar: JarClient<'static>,
    usdc: TokenClient<'static>,
    payer: Address,
    provider: Address,
    secret: BytesN<32>,
    hash: BytesN<32>,
}

fn world() -> World {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let payer = Address::generate(&env);
    StellarAssetClient::new(&env, &sac.address()).mint(&payer, &(TEN * 10));
    let secret = BytesN::from_array(&env, &[7; 32]);
    let hash = env.crypto().sha256(&secret.clone().into()).to_bytes();
    World {
        jar: JarClient::new(&env, &env.register(Jar, ())),
        usdc: TokenClient::new(&env, &sac.address()),
        payer,
        provider: Address::generate(&env),
        secret,
        hash,
        env,
    }
}

impl World {
    fn lock(&self) {
        self.jar.lock(
            &self.payer,
            &self.provider,
            &self.usdc.address,
            &TEN,
            &self.hash,
            &(T0 + 120),
            &(T0 + 172_800),
        );
    }
    fn at(&self, seconds: u64) {
        self.env.ledger().set_timestamp(T0 + seconds);
    }
    fn balances(&self) -> (i128, i128, i128) {
        (
            self.usdc.balance(&self.payer),
            self.usdc.balance(&self.jar.address),
            self.usdc.balance(&self.provider),
        )
    }
}

#[test]
fn the_shops_secret_pays_the_provider() {
    let w = world();
    w.lock();
    assert_eq!(w.balances(), (TEN * 9, TEN, 0));
    w.jar.accept(&w.hash);
    w.jar.claim(&w.secret);
    assert_eq!(w.balances(), (TEN * 9, 0, TEN));
    assert_eq!(w.jar.get(&w.hash).unwrap().state, State::Paid);
}

#[test]
fn a_wrong_secret_opens_nothing() {
    let w = world();
    w.lock();
    w.jar.accept(&w.hash);
    let wrong = BytesN::from_array(&w.env, &[8; 32]);
    assert_eq!(w.jar.try_claim(&wrong), Err(Ok(Error::WrongSecret)));
    assert_eq!(w.balances(), (TEN * 9, TEN, 0));
}

#[test]
fn a_silent_provider_loses_the_payment_after_two_minutes() {
    let w = world();
    w.lock();
    w.at(119);
    assert_eq!(w.jar.try_refund(&w.hash), Err(Ok(Error::TooEarly)));
    w.at(120);
    assert_eq!(w.jar.try_accept(&w.hash), Err(Ok(Error::TooLate)));
    assert_eq!(w.jar.try_claim(&w.secret), Err(Ok(Error::TooLate)));
    w.jar.refund(&w.hash);
    assert_eq!(w.balances(), (TEN * 10, 0, 0));
    assert_eq!(w.jar.get(&w.hash).unwrap().state, State::Returned);
}

#[test]
fn an_accepted_payment_waits_for_the_long_deadline() {
    let w = world();
    w.lock();
    w.at(60);
    w.jar.accept(&w.hash);
    w.at(172_799);
    assert_eq!(w.jar.try_refund(&w.hash), Err(Ok(Error::TooEarly)));
    w.at(172_800);
    assert_eq!(w.jar.try_claim(&w.secret), Err(Ok(Error::TooLate)));
    w.jar.refund(&w.hash);
    assert_eq!(w.balances(), (TEN * 10, 0, 0));
}

#[test]
fn the_provider_can_return_the_money_at_once() {
    let w = world();
    w.lock();
    w.jar.accept(&w.hash);
    w.jar.give_back(&w.hash);
    assert_eq!(w.balances(), (TEN * 10, 0, 0));
    assert_eq!(w.jar.try_claim(&w.secret), Err(Ok(Error::Closed)));
    assert_eq!(w.jar.try_refund(&w.hash), Err(Ok(Error::Closed)));
}

#[test]
fn the_money_leaves_only_once() {
    let w = world();
    w.lock();
    w.jar.accept(&w.hash);
    w.jar.claim(&w.secret);
    assert_eq!(w.jar.try_claim(&w.secret), Err(Ok(Error::Closed)));
    assert_eq!(w.jar.try_give_back(&w.hash), Err(Ok(Error::Closed)));
    w.at(200_000);
    assert_eq!(w.jar.try_refund(&w.hash), Err(Ok(Error::Closed)));
    assert_eq!(w.balances(), (TEN * 9, 0, TEN));
}

#[test]
fn a_used_hash_never_holds_money_again() {
    let w = world();
    w.lock();
    let again = |w: &World| {
        w.jar.try_lock(
            &w.payer,
            &w.provider,
            &w.usdc.address,
            &TEN,
            &w.hash,
            &(T0 + 120),
            &(T0 + 172_800),
        )
    };
    assert_eq!(again(&w), Err(Ok(Error::HashUsed)));
    w.jar.accept(&w.hash);
    w.jar.claim(&w.secret);
    assert_eq!(again(&w), Err(Ok(Error::HashUsed)));
}

#[test]
fn bad_amounts_and_deadlines_are_refused() {
    let w = world();
    let go = |amount: i128, accept_by: u64, refund_at: u64| {
        w.jar.try_lock(
            &w.payer,
            &w.provider,
            &w.usdc.address,
            &amount,
            &w.hash,
            &(T0 + accept_by),
            &(T0 + refund_at),
        )
    };
    assert_eq!(go(0, 120, 172_800), Err(Ok(Error::BadAmount)));
    assert_eq!(go(-1, 120, 172_800), Err(Ok(Error::BadAmount)));
    assert_eq!(go(TEN, 29, 172_800), Err(Ok(Error::BadDeadline)));
    assert_eq!(go(TEN, 3_601, 172_800), Err(Ok(Error::BadDeadline)));
    assert_eq!(go(TEN, 120, 120), Err(Ok(Error::BadDeadline)));
    assert_eq!(go(TEN, 120, MAX_LOCK + 1), Err(Ok(Error::BadDeadline)));
    assert_eq!(w.balances(), (TEN * 10, 0, 0));
}

#[test]
fn an_unknown_hash_is_not_found() {
    let w = world();
    assert_eq!(w.jar.try_accept(&w.hash), Err(Ok(Error::NotFound)));
    assert_eq!(w.jar.try_give_back(&w.hash), Err(Ok(Error::NotFound)));
    assert_eq!(w.jar.try_refund(&w.hash), Err(Ok(Error::NotFound)));
    assert_eq!(w.jar.get(&w.hash), None);
}

#[test]
fn only_the_provider_can_accept_or_give_back() {
    let w = world();
    w.lock();
    let stranger = Address::generate(&w.env);
    for name in ["accept", "give_back"] {
        w.env.mock_auths(&[MockAuth {
            address: &stranger,
            invoke: &MockAuthInvoke {
                contract: &w.jar.address,
                fn_name: name,
                args: (w.hash.clone(),).into_val(&w.env),
                sub_invokes: &[],
            },
        }]);
        let refused = if name == "accept" {
            w.jar.try_accept(&w.hash).is_err()
        } else {
            w.jar.try_give_back(&w.hash).is_err()
        };
        assert!(refused, "{name} must need the provider");
    }
    assert_eq!(w.jar.get(&w.hash).unwrap().state, State::Waiting);
}

#[test]
fn anyone_can_claim_but_only_the_provider_is_paid() {
    let w = world();
    w.lock();
    w.jar.accept(&w.hash);
    w.env.set_auths(&[]);
    w.jar.claim(&w.secret);
    assert_eq!(w.balances(), (TEN * 9, 0, TEN));
}

#[test]
fn anyone_can_refund_but_only_the_payer_is_paid() {
    let w = world();
    w.lock();
    w.at(120);
    w.env.set_auths(&[]);
    w.jar.refund(&w.hash);
    assert_eq!(w.balances(), (TEN * 10, 0, 0));
}

#[test]
fn the_secret_also_works_before_the_promise() {
    let w = world();
    w.lock();
    w.jar.claim(&w.secret);
    assert_eq!(w.balances(), (TEN * 9, 0, TEN));
}

#[test]
fn the_provider_can_give_back_before_promising() {
    let w = world();
    w.lock();
    w.jar.give_back(&w.hash);
    assert_eq!(w.balances(), (TEN * 10, 0, 0));
}
