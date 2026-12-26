extern crate std;
mod bills;
mod random;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    IntoVal,
};

pub const T0: u64 = 1_798_000_000;
const TEN: i128 = 10_0000000;
/// Ten dollars at $50,000 for a bitcoin.
const MSAT: u64 = 20_000_000;
const TWO_DAYS: u64 = 172_800;

/// Stands in for the oracle: whatever price the test has set.
#[contract]
pub struct Oracle;
#[contractimpl]
impl Oracle {
    pub fn set(env: Env, price: i128, at: u64) {
        env.storage().instance().set(
            &1u32,
            &PriceData {
                price,
                timestamp: at,
            },
        );
    }
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        assert_eq!(asset, Asset::Other(symbol_short!("BTC")));
        env.storage().instance().get(&1u32)
    }
    pub fn decimals(_: Env) -> u32 {
        14
    }
}

struct World {
    env: Env,
    jar: JarClient<'static>,
    usdc: TokenClient<'static>,
    oracle: OracleClient<'static>,
    payer: Address,
    provider: Address,
    secret: BytesN<32>,
    hash: BytesN<32>,
}

fn world() -> World {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let sac = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let (payer, provider) = (Address::generate(&env), Address::generate(&env));
    for who in [&payer, &provider] {
        StellarAssetClient::new(&env, &sac).mint(who, &(TEN * 10));
    }
    let oracle = env.register(Oracle, ());
    OracleClient::new(&env, &oracle).set(&(50_000 * 10i128.pow(14)), &T0);
    let jar = JarClient::new(
        &env,
        &env.register(Jar, (sac.clone(), Bitcoin::Signet, oracle.clone())),
    );
    jar.open(
        &provider,
        &String::from_str(&env, "https://provider.example"),
        &TEN,
    );
    let secret = BytesN::from_array(&env, &[7; 32]);
    World {
        usdc: TokenClient::new(&env, &sac),
        hash: env.crypto().sha256(&secret.clone().into()).to_bytes(),
        oracle: OracleClient::new(&env, &oracle),
        jar,
        payer,
        provider,
        secret,
        env,
    }
}

type Said<T> = Result<T, Error>;
impl World {
    fn text(&self, text: &str) -> Bytes {
        Bytes::from_slice(&self.env, text.as_bytes())
    }
    fn bill(&self) -> Bytes {
        self.text(&bills::sign(9, self.hash.to_array(), MSAT, T0, 3_600))
    }
    fn pay_with(
        &self,
        payer: &Address,
        provider: &Address,
        amount: i128,
        bill: &Bytes,
        over: u32,
    ) -> Said<BytesN<32>> {
        match self.jar.try_pay(
            payer,
            provider,
            &amount,
            bill,
            &(T0 + 120),
            &(T0 + TWO_DAYS),
            &over,
        ) {
            Ok(h) => Ok(h.unwrap()),
            Err(e) => Err(e.unwrap()),
        }
    }
    fn pay(&self) {
        assert_eq!(
            self.pay_with(&self.payer, &self.provider, TEN, &self.bill(), 0)
                .unwrap(),
            self.hash
        );
    }
    fn at(&self, seconds: u64) {
        self.env.ledger().set_timestamp(T0 + seconds);
    }
    fn has(&self, who: &Address) -> i128 {
        self.usdc.balance(who)
    }
    /// The payer, the jar, the provider.
    fn balances(&self) -> (i128, i128, i128) {
        (
            self.has(&self.payer),
            self.has(&self.jar.address),
            self.has(&self.provider),
        )
    }
    fn state(&self) -> State {
        self.jar.get(&self.hash, &self.payer).unwrap().state
    }
    fn someone(&self) -> Address {
        let a = Address::generate(&self.env);
        StellarAssetClient::new(&self.env, &self.usdc.address).mint(&a, &(TEN * 10));
        a
    }
    fn tied(&self) -> (i128, i128) {
        let p = self.jar.provider(&self.provider).unwrap();
        (p.bond, p.tied)
    }
}

// --- paying a bill

#[test]
fn the_shops_secret_pays_the_provider_and_leaves_a_receipt() {
    let w = world();
    w.pay();
    assert_eq!(w.balances(), (TEN * 9, TEN * 2, TEN * 9));
    assert_eq!(w.jar.receipt(&w.hash), None);
    w.jar.accept(&w.hash, &w.payer);
    assert_eq!(w.tied(), (TEN, TEN / 10));
    assert_eq!(w.jar.receipt(&w.hash), None);
    w.jar.claim(&w.payer, &w.secret);
    assert_eq!(w.balances(), (TEN * 9, TEN, TEN * 10));
    assert_eq!((w.state(), w.tied()), (State::Paid, (TEN, 0)));
    let r = w.jar.receipt(&w.hash).unwrap();
    assert_eq!(
        (r.shop.msat, r.payer, r.provider, r.amount),
        (MSAT, w.payer.clone(), w.provider.clone(), TEN)
    );
    assert_eq!(r.shop.node, w.jar.read(&w.bill()).node);
}

#[test]
fn only_a_bill_that_the_contract_understands_is_paid() {
    let w = world();
    let try_text = |text: &str| {
        w.jar.try_pay(
            &w.payer,
            &w.provider,
            &TEN,
            &w.text(text),
            &(T0 + 120),
            &(T0 + TWO_DAYS),
            &0,
        )
    };
    let good = bills::sign(9, w.hash.to_array(), MSAT, T0, 3_600);
    // One letter is another.
    let broken = good.replacen("lntbs", "lntbs1", 1);
    assert!(try_text(&broken).is_err());
    assert!(try_text("hello").is_err());
    let open = bills::sign(9, w.hash.to_array(), 0, T0, 3_600);
    assert_eq!(try_text(&open), Err(Ok(Error::OpenAmount)));
    let old = bills::sign(9, w.hash.to_array(), MSAT, T0 - 3_600, 3_600 + 119);
    assert_eq!(try_text(&old), Err(Ok(Error::BillExpired)));
    let real = "lnbc2500u1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpu9qrsgquk0rl77nj30yxdy8j9vdx85fkpmdla2087ne0xh8nhedh8w27kyke0lp53ut353s06fv3qfegext0eh0ymjpf39tuven09sam30g4vgpfna3rh";
    assert_eq!(try_text(real), Err(Ok(Error::OtherNetwork)));
    assert!(try_text(&good).is_ok());
}

#[test]
fn a_price_far_above_the_market_is_refused_by_the_contract() {
    let w = world();
    let price =
        |over: u32, amount: i128| w.pay_with(&w.payer, &w.provider, amount, &w.bill(), over);
    // The shop gets ten dollars. One percent is allowed on top.
    assert_eq!(price(100, TEN + TEN / 100 + 1), Err(Error::TooExpensive));
    w.oracle.set(&(50_000 * 10i128.pow(14)), &(T0 - FRESH - 1));
    assert_eq!(price(100, TEN), Err(Error::NoPrice));
    w.oracle.set(&0, &T0);
    assert_eq!(price(100, TEN), Err(Error::NoPrice));
    w.oracle.set(&(50_000 * 10i128.pow(14)), &(T0 - FRESH));
    assert!(price(100, TEN + TEN / 100).is_ok());
}

#[test]
fn a_wrong_secret_opens_nothing() {
    let w = world();
    w.pay();
    w.jar.accept(&w.hash, &w.payer);
    let wrong = BytesN::from_array(&w.env, &[8; 32]);
    assert_eq!(
        w.jar.try_claim(&w.payer, &wrong),
        Err(Ok(Error::WrongSecret))
    );
    assert_eq!(w.balances().0, TEN * 9);
}

#[test]
fn a_provider_cannot_take_the_money_before_it_has_promised() {
    let w = world();
    w.pay();
    assert_eq!(
        w.jar.try_claim(&w.payer, &w.secret),
        Err(Ok(Error::NotAccepted))
    );
    assert_eq!(
        w.jar.try_refund(&w.hash, &w.payer),
        Err(Ok(Error::TooEarly))
    );
}

#[test]
fn a_silent_provider_loses_the_payment_after_two_minutes() {
    let w = world();
    w.pay();
    w.at(119);
    assert_eq!(
        w.jar.try_refund(&w.hash, &w.payer),
        Err(Ok(Error::TooEarly))
    );
    w.at(120);
    assert_eq!(w.jar.try_accept(&w.hash, &w.payer), Err(Ok(Error::TooLate)));
    w.jar.refund(&w.hash, &w.payer);
    // Silence is no broken promise, so the bond stays whole.
    assert_eq!(
        (w.balances(), w.tied()),
        ((TEN * 10, TEN, TEN * 9), (TEN, 0))
    );
    assert_eq!(w.state(), State::Returned);
    assert_eq!(w.jar.try_refund(&w.hash, &w.payer), Err(Ok(Error::Closed)));
}

#[test]
fn a_broken_promise_costs_the_provider_a_tenth_and_the_payer_gets_it() {
    let w = world();
    w.pay();
    w.at(60);
    w.jar.accept(&w.hash, &w.payer);
    w.at(TWO_DAYS - 1);
    assert_eq!(
        w.jar.try_refund(&w.hash, &w.payer),
        Err(Ok(Error::TooEarly))
    );
    w.at(TWO_DAYS);
    assert_eq!(
        w.jar.try_claim(&w.payer, &w.secret),
        Err(Ok(Error::TooLate))
    );
    w.jar.refund(&w.hash, &w.payer);
    assert_eq!(w.balances(), (TEN * 10 + TEN / 10, TEN - TEN / 10, TEN * 9));
    let p = w.jar.provider(&w.provider).unwrap();
    assert_eq!((p.bond, p.tied, p.broken), (TEN - TEN / 10, 0, 1));
}

#[test]
fn the_provider_can_return_the_money_at_once_and_loses_nothing() {
    let w = world();
    w.pay();
    w.jar.accept(&w.hash, &w.payer);
    w.jar.give_back(&w.hash, &w.payer);
    assert_eq!(
        (w.balances(), w.tied()),
        ((TEN * 10, TEN, TEN * 9), (TEN, 0))
    );
    assert_eq!(w.jar.try_claim(&w.payer, &w.secret), Err(Ok(Error::Closed)));
    // The bill is free again for somebody else.
    let other = w.someone();
    w.pay_with(&other, &w.provider, TEN, &w.bill(), 0).unwrap();
    w.jar.accept(&w.hash, &other);
}

// --- two people and one bill

#[test]
fn a_stranger_cannot_use_up_a_bill_any_more() {
    let w = world();
    let stranger = w.someone();
    // Somebody sees the bill first and locks a crumb under it.
    w.pay_with(&stranger, &stranger, 1, &w.bill(), 0).unwrap();
    // The real payer pays all the same.
    w.pay();
    w.jar.accept(&w.hash, &w.payer);
    w.jar.claim(&w.payer, &w.secret);
    assert_eq!(w.balances().2, TEN * 10);
    // And the stranger can have the crumb back at once.
    w.jar.refund(&w.hash, &stranger);
    assert_eq!(w.has(&stranger), TEN * 10);
}

#[test]
fn two_people_who_pay_the_same_bill_are_never_both_charged() {
    let w = world();
    let (friend, rival) = (w.someone(), w.someone());
    w.jar.open(
        &rival,
        &String::from_str(&w.env, "https://rival.example"),
        &TEN,
    );
    w.pay();
    w.pay_with(&friend, &rival, TEN, &w.bill(), 0).unwrap();
    w.jar.accept(&w.hash, &w.payer);
    // Only one provider can promise, so the other one cannot wait for the secret and take money for nothing.
    assert_eq!(w.jar.try_accept(&w.hash, &friend), Err(Ok(Error::Taken)));
    assert_eq!(
        w.jar.try_claim(&friend, &w.secret),
        Err(Ok(Error::NotAccepted))
    );
    // The friend does not have to wait for the deadline either.
    w.jar.refund(&w.hash, &friend);
    assert_eq!(w.has(&friend), TEN * 10);
    w.jar.claim(&w.payer, &w.secret);
    // A bill that is paid is paid.
    assert_eq!(
        w.pay_with(&w.someone(), &rival, TEN, &w.bill(), 0),
        Err(Error::HashUsed)
    );
}

// --- the bond

#[test]
fn a_promise_needs_a_bond_and_a_tied_bond_stays() {
    let w = world();
    let poor = w.someone();
    w.pay_with(&w.payer, &poor, TEN, &w.bill(), 0).unwrap();
    assert_eq!(
        w.jar.try_accept(&w.hash, &w.payer),
        Err(Ok(Error::BondTooSmall))
    );
    w.jar.open(
        &poor,
        &String::from_str(&w.env, "https://poor.example"),
        &(TEN / 10 - 1),
    );
    assert_eq!(
        w.jar.try_accept(&w.hash, &w.payer),
        Err(Ok(Error::BondTooSmall))
    );
    w.jar.open(
        &poor,
        &String::from_str(&w.env, "https://poor.example/new"),
        &1,
    );
    w.jar.accept(&w.hash, &w.payer);
    assert_eq!(w.jar.try_unbond(&poor, &1), Err(Ok(Error::BondTooSmall)));
    w.jar.claim(&w.payer, &w.secret);
    w.jar.unbond(&poor, &(TEN / 10));
    assert_eq!(w.has(&poor), TEN * 11);
    let all = w.jar.providers(&0, &10);
    assert_eq!(all.len(), 2);
    assert_eq!(
        all.get(1).unwrap().1.url,
        String::from_str(&w.env, "https://poor.example/new")
    );
    assert_eq!(w.jar.providers(&2, &10).len(), 0);
}

// --- being paid

#[test]
fn a_receiver_opens_the_providers_dollars_with_a_secret_of_their_own() {
    let w = world();
    w.jar
        .hold(&w.provider, &w.payer, &TEN, &w.hash, &(T0 + 300));
    // A stranger's lock under the same hash is another lock, and does not get in the way.
    let stranger = w.someone();
    w.jar.hold(&stranger, &w.payer, &1, &w.hash, &(T0 + 300));
    assert_eq!(
        w.jar.try_accept(&w.hash, &w.provider),
        Err(Ok(Error::NotABillLock))
    );
    assert_eq!(
        w.jar.try_give_back(&w.hash, &w.provider),
        Err(Ok(Error::NotABillLock))
    );
    w.jar.claim(&w.provider, &w.secret);
    assert_eq!(w.has(&w.payer), TEN * 11);
    assert_eq!(w.jar.receipt(&w.hash), None);
}

#[test]
fn dollars_that_nobody_opens_go_back_to_the_provider() {
    let w = world();
    w.jar
        .hold(&w.provider, &w.payer, &TEN, &w.hash, &(T0 + 300));
    w.at(299);
    assert_eq!(
        w.jar.try_refund(&w.hash, &w.provider),
        Err(Ok(Error::TooEarly))
    );
    w.at(300);
    assert_eq!(
        w.jar.try_claim(&w.provider, &w.secret),
        Err(Ok(Error::TooLate))
    );
    w.jar.refund(&w.hash, &w.provider);
    assert_eq!(w.has(&w.provider), TEN * 9);
}

// --- rules for all of them

#[test]
fn bad_amounts_deadlines_and_second_uses_are_refused() {
    let w = world();
    for amount in [0, -1] {
        assert_eq!(
            w.pay_with(&w.payer, &w.provider, amount, &w.bill(), 0),
            Err(Error::BadAmount)
        );
    }
    for (accept, refund) in [(29, 600), (3_601, 7_200), (120, 120), (120, 7 * 86_400 + 1)] {
        let r = w.jar.try_pay(
            &w.payer,
            &w.provider,
            &TEN,
            &w.bill(),
            &(T0 + accept),
            &(T0 + refund),
            &0,
        );
        // A bill that lasts an hour is over before the second of these.
        assert!(
            matches!(r, Err(Ok(Error::BadDeadline | Error::BillExpired))),
            "{accept} {refund} {r:?}"
        );
    }
    w.pay();
    assert_eq!(
        w.pay_with(&w.payer, &w.provider, TEN, &w.bill(), 0),
        Err(Error::HashUsed)
    );
    let unknown = BytesN::from_array(&w.env, &[1; 32]);
    assert_eq!(
        w.jar.try_refund(&unknown, &w.payer),
        Err(Ok(Error::NotFound))
    );
}

#[test]
fn each_step_asks_the_right_person() {
    let w = world();
    let nobody: &[MockAuth] = &[];
    let bill = w.bill();
    let args = (
        w.payer.clone(),
        w.provider.clone(),
        TEN,
        bill.clone(),
        T0 + 120,
        T0 + TWO_DAYS,
        0u32,
    );
    assert!(w
        .jar
        .mock_auths(nobody)
        .try_pay(
            &w.payer,
            &w.provider,
            &TEN,
            &bill,
            &(T0 + 120),
            &(T0 + TWO_DAYS),
            &0
        )
        .is_err());
    // The payer signs for exactly this bill, and for one transfer of exactly this amount.
    w.jar
        .mock_auths(&[MockAuth {
            address: &w.payer,
            invoke: &MockAuthInvoke {
                contract: &w.jar.address,
                fn_name: "pay",
                args: args.into_val(&w.env),
                sub_invokes: &[MockAuthInvoke {
                    contract: &w.usdc.address,
                    fn_name: "transfer",
                    args: (w.payer.clone(), w.jar.address.clone(), TEN).into_val(&w.env),
                    sub_invokes: &[],
                }],
            },
        }])
        .pay(
            &w.payer,
            &w.provider,
            &TEN,
            &bill,
            &(T0 + 120),
            &(T0 + TWO_DAYS),
            &0,
        );
    assert!(w
        .jar
        .mock_auths(nobody)
        .try_accept(&w.hash, &w.payer)
        .is_err());
    assert!(w
        .jar
        .mock_auths(nobody)
        .try_give_back(&w.hash, &w.payer)
        .is_err());
    assert!(w
        .jar
        .mock_auths(nobody)
        .try_unbond(&w.provider, &1)
        .is_err());
    assert!(w
        .jar
        .mock_auths(nobody)
        .try_open(&w.provider, &String::from_str(&w.env, "x"), &0)
        .is_err());
    assert!(w
        .jar
        .mock_auths(nobody)
        .try_hold(&w.provider, &w.payer, &TEN, &w.hash, &(T0 + 300))
        .is_err());
    w.env.mock_all_auths();
    w.jar.accept(&w.hash, &w.payer);
    // Anybody may bring the secret. It pays the provider and nobody else.
    w.jar.mock_auths(nobody).claim(&w.payer, &w.secret);
    assert_eq!(w.has(&w.provider), TEN * 10);
}
