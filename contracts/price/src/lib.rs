#![no_std]
//! The price of bitcoin, from several oracles that do not know each other.
//!
//! One feed can stop, be wrong or be bought. So this contract asks all of its feeds, drops the ones that are too old, takes
//! the middle one, and answers only when at least one other feed says nearly the same. When they all disagree there is no
//! price.
//!
//! Some feeds write every few minutes and others only when the price moves. If a quick one is awake and says something else
//! than the middle, there is no price either: two slow feeds that have both stopped agree with each other very well.
//!
//! It answers like any price oracle on Stellar (SEP-40), so a contract that can ask one oracle can ask this one and does not
//! have to change. It has no owner, holds nothing, and its feeds never change.

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, symbol_short, Address,
    BytesN, Env, Symbol, Vec, I256, U256,
};

/// The answer has as many decimals as Reflector's.
const DECIMALS: u32 = 14;
const REDSTONE_DECIMALS: u32 = 8;
const CHAINLINK_DECIMALS: u32 = 18;
/// Two feeds agree when they are at most this far apart, in hundredths of a percent.
pub const CLOSE: i128 = 100;
const WHOLE: i128 = 10_000;
/// A billion dollars for a bitcoin. Above that a feed is broken, and its number must not end up in any sum.
const MOST: i128 = 1_000_000_000 * 10i128.pow(DECIMALS);
/// A feed whose answers may be at most this old, in seconds, is a quick one.
const QUICK: u64 = 3_600;
/// Clocks differ a little. A time further ahead than this is broken, and such an answer would never get old.
const AHEAD: u64 = 300;
const DAY: u32 = 17_280;
const KEEP: u32 = 60 * DAY;

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// Where a price comes from. Each kind speaks a language of its own.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Source {
    /// A contract that speaks SEP-40, for example Reflector.
    Sep40(Address),
    /// A RedStone contract for this one price.
    RedStone(Address),
    /// Chainlink's contract for all prices, and the number of this one.
    Chainlink(Address, BytesN<32>),
}
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Feed {
    pub source: Source,
    /// Seconds. Some feeds write every five minutes. Others write when the price has moved by half a percent, and at least
    /// once a day, so an old price there still means that nothing has happened.
    pub oldest: u64,
}

#[contractclient(name = "Sep40Client")]
pub trait Sep40 {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(env: Env) -> u32;
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RedStonePrice {
    /// Milliseconds.
    pub package_timestamp: u64,
    pub price: U256,
    pub write_timestamp: u64,
}
#[contractclient(name = "RedStoneClient")]
pub trait RedStone {
    fn read_price_data(env: Env) -> RedStonePrice;
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Round {
    pub answer: I256,
    pub round_id: u64,
    pub timestamp: u64,
}
#[contractclient(name = "ChainlinkClient")]
pub trait Chainlink {
    fn latest_round(env: Env, data_id: BytesN<32>, decimals: u32) -> Round;
}

#[contracttype]
enum Key {
    Feeds,
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    /// Fewer than two feeds cannot check each other.
    TooFewFeeds = 1,
}

#[contract]
pub struct Price;

#[contractimpl]
impl Price {
    pub fn __constructor(env: Env, feeds: Vec<Feed>) -> Result<(), Error> {
        if feeds.len() < 2 {
            return Err(Error::TooFewFeeds);
        }
        env.storage().instance().set(&Key::Feeds, &feeds);
        Ok(())
    }

    /// The price of one bitcoin in dollars on which the feeds agree. The time is the moment of this answer, because every
    /// feed was compared with its own promise of freshness just now.
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        if asset != Asset::Other(symbol_short!("BTC")) {
            return None;
        }
        let quotes = Self::quotes(env.clone());
        let mut good: Vec<i128> = Vec::new(&env);
        for seen in quotes.iter().flatten() {
            // From small to large.
            let at = good.iter().filter(|p| *p <= seen.price).count() as u32;
            good.insert(at, seen.price);
        }
        // With an even number, the lower of the two in the middle: it is the safer one for whoever pays.
        let middle = good.get(good.len().checked_sub(1)? / 2)?;
        let close = |p: i128| (p - middle).abs() * WHOLE <= middle * CLOSE;
        let agree = good.iter().filter(|p| close(*p)).count();
        let doubt = Self::feeds(env.clone())
            .iter()
            .zip(quotes.iter())
            .any(|(f, q)| f.oldest <= QUICK && q.is_some_and(|q| !close(q.price)));
        (agree >= 2 && !doubt).then(|| PriceData {
            price: middle,
            timestamp: env.ledger().timestamp(),
        })
    }

    pub fn decimals(_env: Env) -> u32 {
        DECIMALS
    }

    /// What each feed says right now, in the order of `feeds`. Nothing where a feed is silent, broken or too old.
    pub fn quotes(env: Env) -> Vec<Option<PriceData>> {
        let now = env.ledger().timestamp();
        Vec::from_iter(
            &env,
            Self::feeds(env.clone()).iter().map(|f| {
                ask(&env, &f.source)
                    .filter(|p| p.price > 0 && p.price <= MOST)
                    .filter(|p| p.timestamp.saturating_add(f.oldest) >= now)
                    .filter(|p| p.timestamp <= now + AHEAD)
            }),
        )
    }

    pub fn feeds(env: Env) -> Vec<Feed> {
        env.storage().instance().get(&Key::Feeds).unwrap()
    }

    /// Pays two months of storage for the contract and its code. Anybody can call it.
    pub fn stay(env: Env) {
        env.deployer()
            .extend_ttl(env.current_contract_address(), KEEP - DAY, KEEP);
    }
}

/// One feed in its own language. A feed that fails does not take the others with it. One that used up everything a
/// transaction may use would, and no contract can prevent that: then there is no price, and whoever pays is told so.
fn ask(env: &Env, source: &Source) -> Option<PriceData> {
    let (price, decimals, timestamp) = match source {
        Source::Sep40(at) => {
            let feed = Sep40Client::new(env, at);
            let p = feed
                .try_lastprice(&Asset::Other(symbol_short!("BTC")))
                .ok()?
                .ok()??;
            (p.price, feed.try_decimals().ok()?.ok()?, p.timestamp)
        }
        Source::RedStone(at) => {
            let p = RedStoneClient::new(env, at)
                .try_read_price_data()
                .ok()?
                .ok()?;
            let price = i128::try_from(p.price.to_u128()?).ok()?;
            (price, REDSTONE_DECIMALS, p.package_timestamp / 1_000)
        }
        Source::Chainlink(at, id) => {
            let r = ChainlinkClient::new(env, at)
                .try_latest_round(id, &CHAINLINK_DECIMALS)
                .ok()?
                .ok()?;
            (r.answer.to_i128()?, CHAINLINK_DECIMALS, r.timestamp)
        }
    };
    let price = if decimals > DECIMALS {
        price / 10i128.checked_pow(decimals - DECIMALS)?
    } else {
        price.checked_mul(10i128.checked_pow(DECIMALS - decimals)?)?
    };
    Some(PriceData { price, timestamp })
}

#[cfg(test)]
mod test;
