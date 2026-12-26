extern crate std;
use super::*;
use soroban_sdk::{testutils::Ledger, vec};

const T0: u64 = 1_798_000_000;
/// Fifty thousand dollars.
const FIFTY: i128 = 50_000 * 10i128.pow(14);

/// All three languages in one contract. It says what a test has told it.
#[contract]
struct Fake;
#[contractimpl]
impl Fake {
    /// In dollars with fourteen decimals, whatever language it is asked in.
    pub fn set(env: Env, price: i128, at: u64) {
        env.storage().instance().set(&1u32, &(price, at));
    }
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        assert_eq!(asset, Asset::Other(symbol_short!("BTC")));
        let (price, timestamp): (i128, u64) = env.storage().instance().get(&1u32)?;
        Some(PriceData { price, timestamp })
    }
    pub fn decimals(_: Env) -> u32 {
        14
    }
    pub fn read_price_data(env: Env) -> RedStonePrice {
        let (price, at): (i128, u64) = env.storage().instance().get(&1u32).unwrap();
        RedStonePrice {
            package_timestamp: at * 1_000,
            price: U256::from_u128(&env, (price / 1_000_000) as u128),
            write_timestamp: at * 1_000 + 9_000,
        }
    }
    pub fn latest_round(env: Env, data_id: BytesN<32>, decimals: u32) -> Round {
        assert_eq!((data_id.to_array(), decimals), ([1; 32], 18));
        let (price, timestamp): (i128, u64) = env.storage().instance().get(&1u32).unwrap();
        Round {
            answer: I256::from_i128(&env, price * 10_000),
            round_id: 7,
            timestamp,
        }
    }
}

struct World {
    env: Env,
    price: PriceClient<'static>,
    feeds: [FakeClient<'static>; 3],
}
fn world() -> World {
    let env = Env::default();
    env.ledger().set_timestamp(T0);
    let feeds = [(); 3].map(|_| FakeClient::new(&env, &env.register(Fake, ())));
    for f in &feeds {
        f.set(&FIFTY, &T0);
    }
    let list = vec![
        &env,
        Feed {
            source: Source::Sep40(feeds[0].address.clone()),
            oldest: 900,
        },
        Feed {
            source: Source::RedStone(feeds[1].address.clone()),
            oldest: 90_000,
        },
        Feed {
            source: Source::Chainlink(feeds[2].address.clone(), BytesN::from_array(&env, &[1; 32])),
            oldest: 90_000,
        },
    ];
    let price = PriceClient::new(&env, &env.register(Price, (list,)));
    World { env, price, feeds }
}
impl World {
    fn says(&self, prices: [i128; 3]) -> Option<i128> {
        for (f, p) in self.feeds.iter().zip(prices) {
            f.set(&(p * 10i128.pow(14)), &self.env.ledger().timestamp());
        }
        self.now()
    }
    fn now(&self) -> Option<i128> {
        let p = self.price.lastprice(&Asset::Other(symbol_short!("BTC")))?;
        assert_eq!(p.timestamp, self.env.ledger().timestamp());
        Some(p.price / 10i128.pow(14))
    }
}

#[test]
fn three_languages_say_the_same() {
    let w = world();
    let same = Some(PriceData {
        price: FIFTY,
        timestamp: T0,
    });
    assert_eq!(
        w.price.quotes(),
        vec![&w.env, same.clone(), same.clone(), same]
    );
    assert_eq!((w.now(), w.price.decimals()), (Some(50_000), 14));
    assert_eq!(w.price.feeds().len(), 3);
    w.price.stay();
}

#[test]
fn the_middle_one_counts_and_one_liar_changes_nothing() {
    let w = world();
    assert_eq!(w.says([50_000, 50_100, 50_200]), Some(50_100));
    for liar in 1..3 {
        for lie in [1, 1_000_000] {
            let mut p = [50_000; 3];
            p[liar] = lie;
            assert_eq!(w.says(p), Some(50_000), "{liar} says {lie}");
        }
    }
    // Everybody says something else, so nobody can be believed.
    assert_eq!(w.says([50_000, 51_000, 52_000]), None);
    // One percent apart is still the same, and a little more is not.
    assert_eq!(w.says([10_000, 5_000, 10_100]), Some(10_000));
    assert_eq!(w.says([10_000, 5_000, 10_101]), None);
    assert_eq!(w.says([10_000, 10_100, 90_000]), Some(10_100));
    assert_eq!(w.says([9_999, 10_101, 90_000]), None);
}

#[test]
fn two_feeds_that_have_stopped_do_not_beat_the_one_that_is_awake() {
    let w = world();
    // A day later bitcoin has fallen by a fifth. The slow feeds should have written that, and both are still at yesterday.
    let later = T0 + 86_400;
    w.env.ledger().set_timestamp(later);
    let awake = |dollars: i128| w.feeds[0].set(&(dollars * 10i128.pow(14)), &later);
    awake(40_000);
    assert_eq!(w.price.quotes().iter().flatten().count(), 3);
    assert_eq!(w.now(), None);
    // As far apart as two feeds may be, and a little further.
    awake(49_500);
    assert_eq!(w.now(), Some(50_000));
    awake(49_499);
    assert_eq!(w.now(), None);
    awake(50_501);
    assert_eq!(w.now(), None);
    // Up to an hour is quick, and a second more is not.
    let mut list = w.price.feeds();
    for (oldest, seen) in [(3_600, false), (3_601, true)] {
        let mut first = list.get_unchecked(0);
        first.oldest = oldest;
        list.set(0, first);
        let p = PriceClient::new(&w.env, &w.env.register(Price, (list.clone(),)));
        let price = p.lastprice(&Asset::Other(symbol_short!("BTC")));
        assert_eq!(price.is_some(), seen, "{oldest}");
    }
    // When the quick one is silent, the two slow ones are all there is, and they are not too old.
    w.env.ledger().set_timestamp(later + 901);
    assert_eq!(w.now(), Some(50_000));
}

#[test]
fn an_answer_from_the_future_is_no_answer() {
    let w = world();
    w.feeds[0].set(&FIFTY, &(T0 + 300));
    assert!(w.price.quotes().get_unchecked(0).is_some());
    w.feeds[0].set(&FIFTY, &(T0 + 301));
    assert_eq!(w.price.quotes().get_unchecked(0), None);
    // Milliseconds by mistake. Five years later this would still have been a fresh price.
    w.feeds[1].set(&FIFTY, &(T0 * 1_000));
    assert_eq!(w.now(), None);
}

#[test]
fn old_broken_and_silent_feeds_are_left_out() {
    let w = world();
    // The quick feed has stopped for a quarter of an hour. The two slow ones may be a day old.
    w.env.ledger().set_timestamp(T0 + 901);
    assert_eq!(w.price.quotes().iter().flatten().count(), 2);
    assert_eq!(w.now(), Some(50_000));
    w.env.ledger().set_timestamp(T0 + 90_000);
    assert_eq!(w.now(), Some(50_000));
    w.env.ledger().set_timestamp(T0 + 90_001);
    assert_eq!(w.now(), None);
    // One alone is not enough, however fresh it is.
    w.feeds[0].set(&FIFTY, &(T0 + 90_001));
    assert_eq!(w.now(), None);
    w.feeds[1].set(&(FIFTY * 1_005 / 1_000), &(T0 + 90_001));
    assert_eq!(w.now(), Some(50_000)); // The lower one of two.
                                       // Nonsense is no price: nothing, less than nothing, and more than fits.
    w.feeds[2].set(&MOST, &(T0 + 90_001));
    assert!(w.price.quotes().get_unchecked(2).is_some());
    for bad in [0, -1, MOST + 1, i128::MAX / 10_000] {
        w.feeds[2].set(&bad, &(T0 + 90_001));
        assert_eq!(w.price.quotes().get_unchecked(2), None, "{bad}");
    }
}

#[test]
fn a_feed_that_is_not_there_does_not_take_the_others_with_it() {
    let w = world();
    let gone = w.env.register(Fake, ());
    let one = |source| Feed {
        source,
        oldest: 900,
    };
    let at = |i: usize| Source::Sep40(w.feeds[i].address.clone());
    let nobody = <Address as soroban_sdk::testutils::Address>::generate(&w.env);
    for bad in [
        Source::Sep40(gone.clone()),
        Source::RedStone(gone.clone()),
        Source::Chainlink(gone.clone(), BytesN::from_array(&w.env, &[1; 32])),
        Source::Sep40(nobody),
    ] {
        let list = vec![&w.env, one(bad), one(at(0)), one(at(1))];
        let p = PriceClient::new(&w.env, &w.env.register(Price, (list,)));
        assert_eq!(p.quotes().get_unchecked(0), None);
        assert!(p.lastprice(&Asset::Other(symbol_short!("BTC"))).is_some());
    }
    // Two feeds are enough to check each other.
    let two = vec![&w.env, one(at(0)), one(at(1))];
    let p = PriceClient::new(&w.env, &w.env.register(Price, (two,)));
    assert!(p.lastprice(&Asset::Other(symbol_short!("BTC"))).is_some());
    // Nothing else than bitcoin has a price here.
    assert_eq!(w.price.lastprice(&Asset::Other(symbol_short!("ETH"))), None);
    assert_eq!(w.price.lastprice(&Asset::Stellar(gone)), None);
}

#[test]
#[should_panic]
fn one_feed_cannot_check_itself() {
    let w = world();
    let list = vec![
        &w.env,
        Feed {
            source: Source::Sep40(w.feeds[0].address.clone()),
            oldest: 900,
        },
    ];
    w.env.register(Price, (list,));
}
