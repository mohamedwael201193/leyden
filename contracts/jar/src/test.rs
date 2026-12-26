extern crate std;
mod bills;
mod random;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events, IssuerFlags, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Event, IntoVal,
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
    /// Whoever makes the dollars can also stop an account from taking them.
    bank: StellarAssetClient<'static>,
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
    let made = env.register_stellar_asset_contract_v2(Address::generate(&env));
    made.issuer().set_flag(IssuerFlags::RevocableFlag);
    let sac = made.address();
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
        bank: StellarAssetClient::new(&env, &sac),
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
    /// A provider promises to pay for exactly what is in the jar now.
    fn accept(&self, payer: &Address) -> Said<()> {
        let l = self.jar.get(&self.hash, payer).unwrap();
        match self
            .jar
            .try_accept(&self.hash, payer, &l.amount, &l.refund_at)
        {
            Ok(_) => Ok(()),
            Err(e) => Err(e.unwrap()),
        }
    }
    fn receipt(&self) -> Option<Receipt> {
        self.jar
            .receipt(&self.hash, &self.jar.read(&self.bill()).node)
    }
    fn new_provider(&self) -> Address {
        let p = self.someone();
        self.jar.open(
            &p,
            &String::from_str(&self.env, "https://second.example"),
            &TEN,
        );
        p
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
    assert_eq!(w.receipt(), None);
    w.accept(&w.payer).unwrap();
    assert_eq!(w.tied(), (TEN, TEN / 10));
    assert_eq!(w.receipt(), None);
    w.jar.claim(&w.payer, &w.secret);
    assert_eq!(w.balances(), (TEN * 9, TEN, TEN * 10));
    assert_eq!((w.state(), w.tied()), (State::Paid, (TEN, 0)));
    let r = w.receipt().unwrap();
    assert_eq!((r.msat, r.secret, r.at), (MSAT, w.secret.clone(), T0));
    assert_eq!(r.about, w.jar.read(&w.bill()).about);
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
    w.accept(&w.payer).unwrap();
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
    assert_eq!(w.accept(&w.payer), Err(Error::TooLate));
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
    w.accept(&w.payer).unwrap();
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
    w.accept(&w.payer).unwrap();
    w.jar.give_back(&w.hash, &w.payer);
    assert_eq!(
        (w.balances(), w.tied()),
        ((TEN * 10, TEN, TEN * 9), (TEN, 0))
    );
    assert_eq!(w.jar.try_claim(&w.payer, &w.secret), Err(Ok(Error::Closed)));
}

#[test]
fn a_payer_who_takes_no_dollars_cannot_hold_a_provider_to_its_promise() {
    let w = world();
    w.pay();
    w.accept(&w.payer).unwrap();
    // The payer's own bill cannot be paid, and the payer's account takes no dollars any more.
    w.bank.set_authorized(&w.payer, &false);
    assert!(w.jar.try_give_back(&w.hash, &w.payer).is_err());
    assert_eq!(w.tied(), (TEN, TEN / 10));
    w.jar.release(&w.hash, &w.payer);
    assert_eq!((w.state(), w.tied()), (State::Owed, (TEN, 0)));
    for again in [
        w.jar.try_release(&w.hash, &w.payer),
        w.jar.try_give_back(&w.hash, &w.payer),
        w.jar.try_claim(&w.payer, &w.secret),
    ] {
        assert_eq!(again, Err(Ok(Error::Closed)));
    }
    assert!(w.jar.try_refund(&w.hash, &w.payer).is_err());
    // While they wait here, no others can come for the same bill.
    assert_eq!(
        w.pay_with(&w.payer, &w.provider, TEN, &w.bill(), 0),
        Err(Error::HashUsed)
    );
    // Two days later the account takes dollars again. It gets its own, and nothing of the provider's.
    w.at(TWO_DAYS + 1);
    w.bank.set_authorized(&w.payer, &true);
    w.jar.refund(&w.hash, &w.payer);
    assert_eq!(w.balances(), (TEN * 10, TEN, TEN * 9));
    assert_eq!(w.jar.provider(&w.provider).unwrap().broken, 0);
    assert_eq!(w.jar.try_refund(&w.hash, &w.payer), Err(Ok(Error::Closed)));
}

#[test]
fn a_promise_that_is_over_costs_a_tenth_whoever_ends_it() {
    for release in [false, true] {
        let w = world();
        w.pay();
        w.accept(&w.payer).unwrap();
        w.at(TWO_DAYS);
        if release {
            w.jar.release(&w.hash, &w.payer);
            assert_eq!(w.state(), State::Owed);
            w.jar.refund(&w.hash, &w.payer);
        } else {
            w.jar.give_back(&w.hash, &w.payer);
        }
        assert_eq!(w.balances(), (TEN * 10 + TEN / 10, TEN - TEN / 10, TEN * 9));
        let p = w.jar.provider(&w.provider).unwrap();
        assert_eq!((p.bond, p.tied, p.broken), (TEN - TEN / 10, 0, 1));
    }
    // A second earlier it is free.
    let w = world();
    w.pay();
    w.accept(&w.payer).unwrap();
    w.at(TWO_DAYS - 1);
    w.jar.give_back(&w.hash, &w.payer);
    assert_eq!(w.tied(), (TEN, 0));
}

#[test]
fn a_provider_can_let_go_before_it_promised_and_the_payer_need_not_wait() {
    let w = world();
    w.pay();
    w.jar.release(&w.hash, &w.payer);
    w.jar.refund(&w.hash, &w.payer);
    assert_eq!(
        (w.balances(), w.tied()),
        ((TEN * 10, TEN, TEN * 9), (TEN, 0))
    );
    w.jar
        .hold(&w.provider, &w.payer, &TEN, &w.hash, &(T0 + 300));
    assert_eq!(
        w.jar.try_release(&w.hash, &w.provider),
        Err(Ok(Error::NotABillLock))
    );
}

#[test]
fn the_ledger_shows_what_the_contract_has_read() {
    let w = world();
    w.pay();
    let shown = Locked {
        payee: w.provider.clone(),
        hash: w.hash.clone(),
        payer: w.payer.clone(),
        amount: TEN,
        accept_by: T0 + 120,
        refund_at: T0 + TWO_DAYS,
        node: BytesN::from_array(&w.env, &bills::node_of(9)),
        msat: MSAT,
    };
    assert_eq!(
        w.env.events().all().filter_by_contract(&w.jar.address),
        std::vec![shown.to_xdr(&w.env, &w.jar.address)]
    );
}

#[test]
fn after_the_dollars_came_back_the_same_bill_can_go_to_another_provider() {
    let w = world();
    let second = w.new_provider();
    w.pay();
    // The first provider stays silent.
    w.at(120);
    w.jar.refund(&w.hash, &w.payer);
    let again = |p: &Address| {
        w.jar.try_pay(
            &w.payer,
            p,
            &TEN,
            &w.bill(),
            &(T0 + 240),
            &(T0 + TWO_DAYS),
            &0,
        )
    };
    assert!(again(&second).is_ok());
    // One at a time, or the payer would pay twice.
    assert_eq!(again(&w.provider), Err(Ok(Error::HashUsed)));
    // The first provider has nothing to do with it any more, and only the second one is paid.
    w.accept(&w.payer).unwrap();
    w.jar.claim(&w.payer, &w.secret);
    assert_eq!((w.has(&second), w.has(&w.provider)), (TEN * 10, TEN * 9));
}

// --- two people and one bill

#[test]
fn a_stranger_cannot_stand_in_the_way_of_a_payment() {
    let w = world();
    let (stranger, helper) = (w.someone(), w.new_provider());
    // Somebody sees the bill first, locks a crumb under it, and a friendly provider promises to pay it and never does.
    w.pay_with(&stranger, &helper, 1, &w.bill(), 0).unwrap();
    w.accept(&stranger).unwrap();
    // The real payer pays all the same.
    w.pay();
    w.accept(&w.payer).unwrap();
    w.jar.claim(&w.payer, &w.secret);
    assert_eq!(w.balances().2, TEN * 10);
}

#[test]
fn nobody_can_use_a_public_secret_to_take_what_a_provider_has_earned() {
    let w = world();
    let (stranger, helper) = (w.someone(), w.new_provider());
    w.pay_with(&stranger, &helper, 1, &w.bill(), 0).unwrap();
    w.accept(&stranger).unwrap();
    w.pay();
    w.accept(&w.payer).unwrap();
    // The provider has paid the shop and shows the secret. Somebody is faster with it, for a lock of their own.
    w.jar.claim(&stranger, &w.secret);
    // The provider still gets its dollars.
    w.jar.claim(&w.payer, &w.secret);
    assert_eq!(w.has(&w.provider), TEN * 10);
}

#[test]
fn a_paid_bill_cannot_be_paid_again() {
    let w = world();
    let (late, second) = (w.someone(), w.new_provider());
    w.pay_with(&late, &second, TEN, &w.bill(), 0).unwrap();
    w.pay();
    w.accept(&w.payer).unwrap();
    w.jar.claim(&w.payer, &w.secret);
    // The secret is public now. A provider that had not promised yet cannot use it to take money for nothing.
    assert_eq!(w.accept(&late), Err(Error::HashUsed));
    assert_eq!(
        w.jar.try_claim(&late, &w.secret),
        Err(Ok(Error::NotAccepted))
    );
    // And nobody has to wait for the deadline to have the dollars back.
    w.jar.refund(&w.hash, &late);
    assert_eq!(w.has(&late), TEN * 10);
    assert_eq!(
        w.pay_with(&w.someone(), &second, TEN, &w.bill(), 0),
        Err(Error::HashUsed)
    );
}

#[test]
fn a_provider_promises_only_for_the_dollars_that_it_has_seen() {
    let w = world();
    w.pay();
    // The provider looks at ten dollars. The payer takes them back at the last moment and puts a crumb in their place.
    w.at(120);
    w.jar.refund(&w.hash, &w.payer);
    let put = |amount: i128, refund_at: u64| {
        w.jar.pay(
            &w.payer,
            &w.provider,
            &amount,
            &w.bill(),
            &(T0 + 240),
            &refund_at,
            &0,
        );
    };
    let promise = || w.jar.try_accept(&w.hash, &w.payer, &TEN, &(T0 + TWO_DAYS));
    put(1, T0 + TWO_DAYS);
    assert_eq!(promise(), Err(Ok(Error::Changed)));
    w.jar.give_back(&w.hash, &w.payer);
    // Or for so short a time that the shop could be paid after the dollars are gone.
    put(TEN, T0 + 241);
    assert_eq!(promise(), Err(Ok(Error::Changed)));
}

#[test]
fn anybody_can_see_what_the_jar_was_made_with() {
    let w = world();
    let s = w.jar.setup();
    assert_eq!(
        (s.token, s.bitcoin, s.oracle),
        (
            w.usdc.address.clone(),
            Bitcoin::Signet,
            w.oracle.address.clone()
        )
    );
    w.jar.stay();
}

#[test]
fn a_forged_bill_with_the_same_hash_touches_nothing() {
    let w = world();
    let (thief, helper) = (w.someone(), w.new_provider());
    // Another node signs a bill of its own for the shop's hash and asks for a fortune.
    let forged = w.text(&bills::sign(66, w.hash.to_array(), MSAT * 1_000, T0, 3_600));
    w.pay_with(&thief, &helper, 1, &forged, 0).unwrap();
    w.accept(&thief).unwrap();
    w.pay();
    w.accept(&w.payer).unwrap();
    // The thief is first with the public secret, and has a receipt for the forged bill only.
    w.jar.claim(&thief, &w.secret);
    assert_eq!(w.receipt(), None);
    w.jar.claim(&w.payer, &w.secret);
    assert_eq!(w.receipt().unwrap().msat, MSAT);
}

// --- the bond

#[test]
fn a_promise_needs_a_bond_and_a_tied_bond_stays() {
    let w = world();
    let poor = w.someone();
    let pay = |amount: i128| w.pay_with(&w.payer, &poor, amount, &w.bill(), 0);
    let open = |url: &str, bond: i128| match w.jar.try_open(
        &poor,
        &String::from_str(&w.env, url),
        &bond,
    ) {
        Ok(_) => Ok(()),
        Err(e) => Err(e.unwrap()),
    };
    assert_eq!(pay(TEN), Err(Error::BondTooSmall));
    // A new provider brings at least a dollar. Later it may add as little as it likes, or nothing.
    assert_eq!(
        open("https://poor.example", LEAST_BOND - 1),
        Err(Error::BondTooSmall)
    );
    open("https://poor.example", LEAST_BOND * 2).unwrap();
    // The first dollar stands behind nothing. The second one is enough for ten.
    assert_eq!(pay(TEN + 10), Err(Error::BondTooSmall));
    pay(TEN).unwrap();
    // The bond may be gone when the promise is made, and then there is no promise.
    w.jar.unbond(&poor, &1);
    assert_eq!(w.accept(&w.payer), Err(Error::BondTooSmall));
    open("https://poor.example/new", 1).unwrap();
    w.accept(&w.payer).unwrap();
    assert_eq!(w.jar.try_unbond(&poor, &1), Err(Ok(Error::BondTooSmall)));
    assert_eq!(w.jar.try_leave(&poor), Err(Ok(Error::BondTooSmall)));
    w.jar.claim(&w.payer, &w.secret);
    // One dollar stays as long as it is on the list. So it cannot get out through a broken promise to itself either.
    assert_eq!(
        w.jar.try_unbond(&poor, &(LEAST_BOND + 1)),
        Err(Ok(Error::BondTooSmall))
    );
    w.jar.unbond(&poor, &LEAST_BOND);
    let all = w.jar.providers(&0, &10);
    assert_eq!(all.len(), 2);
    assert_eq!(
        all.get(1).unwrap().1.url,
        String::from_str(&w.env, "https://poor.example/new")
    );
    assert_eq!(w.jar.providers(&2, &10).len(), 0);
    w.jar.leave(&poor);
    assert_eq!(w.has(&poor), TEN * 11);
    assert_eq!(w.jar.provider(&poor), None);
    assert_eq!(w.jar.try_leave(&poor), Err(Ok(Error::NotFound)));
}

#[test]
fn the_last_dollar_cannot_be_broken_out_of_the_list() {
    let w = world();
    let thief = w.someone();
    let open = |bond: i128| {
        w.jar.open(
            &thief,
            &String::from_str(&w.env, "https://t.example"),
            &bond,
        );
    };
    open(LEAST_BOND);
    assert_eq!(
        w.pay_with(&thief, &thief, 1, &w.bill(), 0),
        Err(Error::BondTooSmall)
    );
    // With a second dollar the thief can break a promise to themselves. That dollar comes back, and the first one stays.
    open(LEAST_BOND);
    w.pay_with(&thief, &thief, TEN, &w.bill(), 0).unwrap();
    w.accept(&thief).unwrap();
    w.at(TWO_DAYS);
    w.jar.refund(&w.hash, &thief);
    let p = w.jar.provider(&thief).unwrap();
    assert_eq!((p.bond, p.tied, p.broken), (LEAST_BOND, 0, 1));
}

#[test]
fn whoever_leaves_makes_room_for_the_last_one_on_the_list() {
    let w = world();
    let (b, c) = (w.new_provider(), w.new_provider());
    let list = || -> std::vec::Vec<Address> {
        w.jar
            .providers(&0, &50)
            .iter()
            .enumerate()
            .map(|(i, (who, p))| {
                assert_eq!(p.place, i as u32);
                who
            })
            .collect()
    };
    assert_eq!(list(), [w.provider.clone(), b.clone(), c.clone()]);
    w.jar.leave(&w.provider);
    assert_eq!(list(), [c.clone(), b.clone()]);
    // The one that moved can still change its address, and leave.
    w.jar
        .open(&c, &String::from_str(&w.env, "https://c.example"), &0);
    assert_eq!(list(), [c.clone(), b.clone()]);
    w.jar.leave(&b);
    w.jar.leave(&c);
    assert_eq!(list(), []);
    assert_eq!(w.has(&w.jar.address), 0);
    // And the first one can come back.
    w.jar.open(
        &w.provider,
        &String::from_str(&w.env, "https://again.example"),
        &LEAST_BOND,
    );
    assert_eq!(list(), std::slice::from_ref(&w.provider));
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
        w.jar.try_accept(&w.hash, &w.provider, &TEN, &(T0 + 301)),
        Err(Ok(Error::NotABillLock))
    );
    assert_eq!(
        w.jar.try_give_back(&w.hash, &w.provider),
        Err(Ok(Error::NotABillLock))
    );
    w.jar.claim(&w.provider, &w.secret);
    assert_eq!(w.has(&w.payer), TEN * 11);
    assert_eq!(w.receipt(), None);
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
    // The secret may be on its way. Nobody can put a crumb under it now.
    let crumb = w
        .jar
        .try_hold(&w.provider, &w.payer, &1, &w.hash, &(T0 + 600));
    assert_eq!(crumb, Err(Ok(Error::HashUsed)));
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

/// The last value that is allowed, and the first that is not.
#[test]
fn every_limit_holds_to_the_second_and_to_the_cent() {
    let w = world();
    // An hour to accept, a week in the jar, and a bill that ends in the very second in which a provider has to answer.
    let week = bills::sign(9, w.hash.to_array(), MSAT, T0, MAX_ACCEPT);
    let try_pay = |accept: u64, refund: u64| {
        w.jar.try_pay(
            &w.payer,
            &w.provider,
            &TEN,
            &w.text(&week),
            &(T0 + accept),
            &(T0 + refund),
            &0,
        )
    };
    assert_eq!(
        try_pay(MAX_ACCEPT, MAX_LOCK + 1),
        Err(Ok(Error::BadDeadline))
    );
    assert_eq!(
        try_pay(MAX_ACCEPT + 1, MAX_LOCK),
        Err(Ok(Error::BillExpired))
    );
    assert!(try_pay(MAX_ACCEPT, MAX_LOCK).is_ok());
    let late = w
        .jar
        .try_hold(&w.provider, &w.payer, &TEN, &w.hash, &(T0 + MAX_ACCEPT + 1));
    assert_eq!(late, Err(Ok(Error::BadDeadline)));
    w.jar
        .hold(&w.provider, &w.payer, &TEN, &w.hash, &(T0 + MAX_ACCEPT));

    // The web address and the bond of a provider.
    let long = |n: usize| String::from_str(&w.env, &"a".repeat(n));
    w.jar.open(&w.provider, &long(200), &0);
    assert_eq!(
        w.jar.try_open(&w.provider, &long(201), &0),
        Err(Ok(Error::BadAmount))
    );
    assert_eq!(
        w.jar.try_open(&w.provider, &long(9), &-1),
        Err(Ok(Error::BadAmount))
    );
    for amount in [0, -1] {
        assert_eq!(
            w.jar.try_unbond(&w.provider, &amount),
            Err(Ok(Error::BadAmount))
        );
    }
    assert_eq!(w.tied().0, TEN);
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
        .try_accept(&w.hash, &w.payer, &TEN, &(T0 + TWO_DAYS))
        .is_err());
    assert!(w
        .jar
        .mock_auths(nobody)
        .try_give_back(&w.hash, &w.payer)
        .is_err());
    assert!(w
        .jar
        .mock_auths(nobody)
        .try_release(&w.hash, &w.payer)
        .is_err());
    assert!(w.jar.mock_auths(nobody).try_leave(&w.provider).is_err());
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
    w.accept(&w.payer).unwrap();
    // Anybody may bring the secret. It pays the provider and nobody else.
    w.jar.mock_auths(nobody).claim(&w.payer, &w.secret);
    assert_eq!(w.has(&w.provider), TEN * 10);
}
