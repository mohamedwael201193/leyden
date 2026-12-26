#![no_std]
// One call locks everything, so the payer signs once.
#![allow(clippy::too_many_arguments)]
//! The jar holds a payer's dollars until a shop's own proof of payment opens it.
//!
//! A Lightning bill carries a hash, and the shop's node has signed it. Paying the bill reveals the 32-byte secret behind
//! that hash, so the secret is the shop's receipt.
//!
//! **Paying a bill**
//! 1. `pay`: the payer puts dollars in the jar and hands in the bill itself. The contract reads it: the shop's signature,
//!    the hash, the amount, the date. So the payer signs for the bill and not for what somebody says about it.
//! 2. `accept`: a provider promises to pay the shop, and ties a tenth of the amount from its bond to that promise.
//! 3. `claim`: the secret sends the dollars to the provider, and only there. The bill is paid, and `receipt` says so to
//!    every other contract.
//! 4. `give_back`: the provider could not pay the shop and returns the dollars at once. If the payer's account does not
//!    take them, `release` ends the promise all the same, and the dollars wait in the jar for the payer.
//! 5. `refund`: time ran out, and anyone can send the dollars back to the payer. If a provider had promised, what it had
//!    tied to the promise goes with them.
//!
//! **Being paid**
//! `hold` is the same the other way round. A provider puts its own dollars in the jar under a hash that the receiver made,
//! and the receiver opens it with the secret.
//!
//! There is no owner, no fee and no way to change the code. Anybody can be a provider.

use bill::{Bill, BillError, Bitcoin};
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, symbol_short, token, Address, Bytes, BytesN, Env, String, Symbol, Vec,
};

pub mod bill;

/// A provider has to accept between 30 seconds and one hour after the lock.
pub const MIN_ACCEPT: u64 = 30;
pub const MAX_ACCEPT: u64 = 3_600;
/// Money never stays locked for more than seven days.
pub const MAX_LOCK: u64 = 7 * 86_400;
/// The part of a payment, in hundredths of a percent, that a provider loses to the payer when it breaks its promise.
pub const STAKE: i128 = 1_000;
/// One dollar. It stays in the jar for as long as a provider is on the list, so that nobody can fill the list for nothing.
/// No promise can tie it either, or somebody could break a promise to themselves and have it back.
pub const LEAST_BOND: i128 = 10_000_000;
/// A price older than this is no price.
pub const FRESH: u64 = 900;
const WHOLE: i128 = 10_000;

const DAY: u32 = 17_280;
const KEEP: u32 = 60 * DAY;

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum State {
    /// The dollars are in the jar and nobody has answered yet.
    Waiting = 0,
    /// A provider promised to pay the shop.
    Accepted = 1,
    /// The secret was shown and the payee has the dollars.
    Paid = 2,
    /// The dollars went back to the payer.
    Returned = 3,
    /// The provider has let go of the dollars, and they wait here for the payer. Anyone can send them with `refund`.
    Owed = 4,
}

/// The part of a bill that the jar remembers.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Shop {
    /// The Lightning node that signed the bill and that is paid.
    pub node: BytesN<33>,
    pub msat: u64,
    /// SHA-256 of what the bill says it is for.
    pub about: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Kind {
    /// Dollars for a provider that pays this bill.
    Bill(Shop),
    /// Dollars of a provider for somebody who is paid over Lightning.
    Hold,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Lock {
    pub payer: Address,
    pub payee: Address,
    pub amount: i128,
    /// After this moment the payer can leave, unless a provider has accepted.
    pub accept_by: u64,
    /// After this moment the payer can always leave.
    pub refund_at: u64,
    pub state: State,
    pub kind: Kind,
}

/// Somebody who pays bills for others.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Provider {
    /// Where its quotes can be asked for.
    pub url: String,
    /// The dollars that it stands to lose, and the part of them that is tied to open promises.
    pub bond: i128,
    pub tied: i128,
    /// Promises that it broke since it joined the list. Good deeds are not counted, because anybody can do those with a shop
    /// of their own. And a clean record says little about somebody new, so what counts is the bond.
    pub broken: u32,
    /// Its place on the list. The last one moves into the place of a provider that leaves.
    pub place: u32,
}

impl Provider {
    /// What it can still promise with, or take out.
    fn free(&self) -> i128 {
        self.bond - self.tied - LEAST_BOND
    }
}

/// What the jar knows about a bill whose secret it has seen: the shop's own node has given it out, and on Lightning a node
/// does that when it is paid. It says nothing about who paid, because the secret is public from this moment on.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Receipt {
    pub msat: u64,
    /// SHA-256 of what the bill says it is for.
    pub about: BytesN<32>,
    pub secret: BytesN<32>,
    pub at: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Setup {
    pub token: Address,
    pub bitcoin: Bitcoin,
    pub oracle: Address,
}

#[contracttype]
enum Key {
    Token,
    Bitcoin,
    Oracle,
    Lock(BytesN<32>, Address),
    /// The receipt of a bill that was paid, by its hash and the node that signed it. Anybody can sign a bill of their own
    /// with somebody else's hash, and that must not touch the real one.
    Paid(BytesN<32>, BytesN<33>),
    Provider(Address),
    /// All providers, by their place on the list.
    At(u32),
    Count,
}

/// 9 to 19 stay free, because the dollar's own contract uses those numbers and wallets have to tell them apart.
#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    /// The amount must be above zero.
    BadAmount = 1,
    /// The two deadlines are too short, too long or in the wrong order.
    BadDeadline = 2,
    /// The bill was paid already, or this payer still has dollars in the jar for it.
    HashUsed = 3,
    /// Nothing is locked here.
    NotFound = 4,
    /// The dollars already left the jar.
    Closed = 5,
    /// The secret does not fit the lock.
    WrongSecret = 6,
    /// Too late for this step.
    TooLate = 7,
    /// Too early to take the money back.
    TooEarly = 8,

    /// These are not the dollars that the provider has seen.
    Changed = 20,
    /// Nobody has promised to pay this bill yet.
    NotAccepted = 21,
    /// Not enough free bond for this.
    BondTooSmall = 22,
    /// The shop left the amount open, so the contract cannot know what is paid.
    OpenAmount = 23,
    /// The bill runs out before a provider has to answer.
    BillExpired = 24,
    /// The bill belongs to another Bitcoin network.
    OtherNetwork = 25,
    /// The price is further above the market than the payer allows.
    TooExpensive = 26,
    /// The oracle has no fresh price.
    NoPrice = 27,
    /// Only bills are accepted or given back.
    NotABillLock = 28,
}

/// Dollars for a bill, with what the contract has read in it.
#[contractevent]
pub struct Locked {
    #[topic]
    pub payee: Address,
    #[topic]
    pub hash: BytesN<32>,
    pub payer: Address,
    pub amount: i128,
    pub accept_by: u64,
    pub refund_at: u64,
    /// The shop's Lightning node, and what it gets.
    pub node: BytesN<33>,
    pub msat: u64,
}

/// Dollars of a provider for somebody who is paid over Lightning.
#[contractevent]
pub struct Held {
    #[topic]
    pub payee: Address,
    #[topic]
    pub hash: BytesN<32>,
    pub payer: Address,
    pub amount: i128,
    pub until: u64,
}

#[contractevent]
pub struct Accepted {
    #[topic]
    pub payee: Address,
    #[topic]
    pub hash: BytesN<32>,
    pub payer: Address,
}

#[contractevent]
pub struct Claimed {
    #[topic]
    pub payee: Address,
    #[topic]
    pub hash: BytesN<32>,
    pub payer: Address,
    pub secret: BytesN<32>,
    pub amount: i128,
}

#[contractevent]
pub struct Returned {
    #[topic]
    pub payee: Address,
    #[topic]
    pub hash: BytesN<32>,
    pub payer: Address,
    pub amount: i128,
    /// What a broken promise cost the provider. It is part of what the payer got.
    pub extra: i128,
}

/// The provider let go of the dollars, and they wait in the jar for the payer. `Returned` follows when they leave.
#[contractevent]
pub struct Released {
    #[topic]
    pub payee: Address,
    #[topic]
    pub hash: BytesN<32>,
    pub payer: Address,
    pub amount: i128,
    pub extra: i128,
}

#[contractevent]
pub struct Left {
    #[topic]
    pub provider: Address,
}

#[contractevent]
pub struct Bonded {
    #[topic]
    pub provider: Address,
    pub url: String,
    pub bond: i128,
}

/// The part of a price oracle (SEP-40) that the jar needs.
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
#[contractclient(name = "OracleClient")]
pub trait PriceOracle {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(env: Env) -> u32;
}

#[contract]
pub struct Jar;

#[contractimpl]
impl Jar {
    /// `token` is the only money the jar holds, `bitcoin` the network whose bills it reads, and `oracle` knows the price of
    /// bitcoin in dollars (SEP-40).
    pub fn __constructor(env: Env, token: Address, bitcoin: Bitcoin, oracle: Address) {
        let store = env.storage().instance();
        store.set(&Key::Token, &token);
        store.set(&Key::Bitcoin, &bitcoin);
        store.set(&Key::Oracle, &oracle);
    }

    /// Puts the payer's dollars in the jar for a provider that pays this bill. Returns the hash of the bill.
    ///
    /// `most_over` is how far above the market the price may be, in hundredths of a percent, and zero asks nobody. The
    /// contract can check that because it has read in the bill what the shop gets.
    pub fn pay(
        env: Env,
        payer: Address,
        provider: Address,
        amount: i128,
        bill: Bytes,
        accept_by: u64,
        refund_at: u64,
        most_over: u32,
    ) -> Result<BytesN<32>, Error> {
        payer.require_auth();
        let b = read_or_stop(&env, &bill);
        if b.bitcoin != env.storage().instance().get(&Key::Bitcoin).unwrap() {
            return Err(Error::OtherNetwork);
        }
        if b.msat == 0 {
            return Err(Error::OpenAmount);
        }
        if b.ends < accept_by {
            return Err(Error::BillExpired);
        }
        if most_over > 0 {
            fair(&env, amount, b.msat, most_over)?;
        }
        if paid(&env, &b.hash, &b.node) {
            return Err(Error::HashUsed);
        }
        // Dollars for somebody who cannot promise anything would only wait for nothing.
        let p = self::provider(&env, &provider).ok_or(Error::BondTooSmall)?;
        if stake(amount) > p.free() {
            return Err(Error::BondTooSmall);
        }
        let kind = Kind::Bill(Shop {
            node: b.node,
            msat: b.msat,
            about: b.about,
        });
        put_in(
            &env, payer, provider, amount, &b.hash, accept_by, refund_at, kind,
        )?;
        Ok(b.hash)
    }

    /// Puts a provider's own dollars in the jar for somebody who is paid over Lightning and who made the secret.
    pub fn hold(
        env: Env,
        provider: Address,
        payee: Address,
        amount: i128,
        hash: BytesN<32>,
        until: u64,
    ) -> Result<(), Error> {
        provider.require_auth();
        put_in(
            &env,
            provider,
            payee,
            amount,
            &hash,
            until,
            until.saturating_add(1),
            Kind::Hold,
        )
    }

    /// A provider promises to pay the shop. It must do this before it sends anything.
    ///
    /// Many people can have dollars in the jar for one bill, each with a provider of their own, so nobody can stand in the
    /// way of a payment. The shop's node takes only one of them, and the others are given back.
    ///
    /// `amount` and `refund_at` are what the provider has seen. If the payer took the dollars back in the meantime and put
    /// fewer in, or for a shorter time, there is no promise.
    pub fn accept(
        env: Env,
        hash: BytesN<32>,
        payer: Address,
        amount: i128,
        refund_at: u64,
    ) -> Result<(), Error> {
        let (key, mut lock) = load(&env, &hash, &payer)?;
        lock.payee.require_auth();
        let Kind::Bill(shop) = &lock.kind else {
            return Err(Error::NotABillLock);
        };
        if lock.state != State::Waiting {
            return Err(Error::Closed);
        }
        if lock.amount != amount || lock.refund_at != refund_at {
            return Err(Error::Changed);
        }
        if env.ledger().timestamp() >= lock.accept_by {
            return Err(Error::TooLate);
        }
        if paid(&env, &hash, &shop.node) {
            return Err(Error::HashUsed);
        }
        let mut p = provider(&env, &lock.payee).ok_or(Error::BondTooSmall)?;
        if stake(lock.amount) > p.free() {
            return Err(Error::BondTooSmall);
        }
        p.tied += stake(lock.amount);
        keep(&env, &Key::Provider(lock.payee.clone()), &p);

        lock.state = State::Accepted;
        keep(&env, &key, &lock);
        Accepted {
            payee: lock.payee,
            hash,
            payer,
        }
        .publish(&env);
        Ok(())
    }

    /// Opens the lock of `payer` with the secret. Anyone can call it, but only the payee is paid.
    pub fn claim(env: Env, payer: Address, secret: BytesN<32>) -> Result<(), Error> {
        let hash = env.crypto().sha256(&secret.clone().into()).to_bytes();
        let (key, mut lock) = load(&env, &hash, &payer).map_err(|_| Error::WrongSecret)?;
        let deadline = match (&lock.kind, lock.state) {
            (Kind::Bill(_), State::Waiting) => return Err(Error::NotAccepted),
            (Kind::Bill(_), State::Accepted) => lock.refund_at,
            (Kind::Hold, State::Waiting) => lock.accept_by,
            _ => return Err(Error::Closed),
        };
        if env.ledger().timestamp() >= deadline {
            return Err(Error::TooLate);
        }
        if let Kind::Bill(shop) = &lock.kind {
            settle(&env, &lock, true);
            if !paid(&env, &hash, &shop.node) {
                let receipt = Receipt {
                    msat: shop.msat,
                    about: shop.about.clone(),
                    secret: secret.clone(),
                    at: env.ledger().timestamp(),
                };
                keep(&env, &Key::Paid(hash.clone(), shop.node.clone()), &receipt);
            }
        }
        lock.state = State::Paid;
        keep(&env, &key, &lock);
        send(&env, &lock.payee, lock.amount);
        Claimed {
            payee: lock.payee,
            hash,
            payer,
            secret,
            amount: lock.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// The provider could not pay the shop, so it returns the dollars without any wait. Before `refund_at` that is no broken
    /// promise, however long it took: a shop can hold a Lightning payment for hours, and the provider cannot help it.
    pub fn give_back(env: Env, hash: BytesN<32>, payer: Address) -> Result<(), Error> {
        let (key, lock, extra) = let_go(&env, &hash, &payer)?;
        send_home(&env, key, lock, hash, extra);
        Ok(())
    }

    /// The same without sending anything. A payer whose account cannot take dollars, by accident or on purpose, must not
    /// be able to hold a provider to a promise that it wants to end. This call touches nothing of the payer's, so nothing
    /// of the payer's can stop it. The dollars wait here, and `refund` sends them as soon as the account takes them.
    pub fn release(env: Env, hash: BytesN<32>, payer: Address) -> Result<(), Error> {
        let (key, mut lock, extra) = let_go(&env, &hash, &payer)?;
        lock.state = State::Owed;
        lock.amount += extra;
        keep(&env, &key, &lock);
        Released {
            payee: lock.payee,
            hash,
            payer,
            amount: lock.amount,
            extra,
        }
        .publish(&env);
        Ok(())
    }

    /// Time ran out. Anyone can call it, and the dollars can only go to the payer.
    pub fn refund(env: Env, hash: BytesN<32>, payer: Address) -> Result<(), Error> {
        let (key, lock) = load(&env, &hash, &payer)?;
        let now = env.ledger().timestamp();
        let mut extra = 0;
        // Nobody can accept this one any more once somebody else has paid the bill.
        let over = matches!(&lock.kind, Kind::Bill(shop) if paid(&env, &hash, &shop.node));
        match lock.state {
            State::Owed => {}
            State::Waiting if over || now >= lock.accept_by => {}
            State::Accepted if now >= lock.refund_at => {
                extra = stake(lock.amount);
                settle(&env, &lock, false);
            }
            State::Waiting | State::Accepted => return Err(Error::TooEarly),
            _ => return Err(Error::Closed),
        }
        send_home(&env, key, lock, hash, extra);
        Ok(())
    }

    /// Anybody can be a provider. The bond is what it stands to lose, and `url` is where wallets ask it for a price.
    /// Calling it again changes the address and adds to the bond.
    pub fn open(env: Env, provider: Address, url: String, bond: i128) -> Result<(), Error> {
        provider.require_auth();
        if bond < 0 || url.len() > 200 {
            return Err(Error::BadAmount);
        }
        let store = env.storage().persistent();
        let key = Key::Provider(provider.clone());
        if bond < LEAST_BOND && !store.has(&key) {
            return Err(Error::BondTooSmall);
        }
        let mut p = store.get(&key).unwrap_or_else(|| {
            let n = count(&env);
            env.storage().instance().set(&Key::Count, &(n + 1));
            Provider {
                url: url.clone(),
                bond: 0,
                tied: 0,
                broken: 0,
                place: n,
            }
        });
        // Written each time, so that the place on the list lives as long as the provider.
        keep(&env, &Key::At(p.place), &provider);
        p.url = url.clone();
        p.bond += bond;
        keep(&env, &key, &p);
        if bond > 0 {
            money(&env).transfer(&provider, env.current_contract_address(), &bond);
        }
        Bonded {
            provider,
            url,
            bond: p.bond,
        }
        .publish(&env);
        Ok(())
    }

    /// Takes a part of the bond out again, as long as it is not tied to a promise. A dollar stays until `leave`.
    pub fn unbond(env: Env, provider: Address, amount: i128) -> Result<(), Error> {
        provider.require_auth();
        let key = Key::Provider(provider.clone());
        let mut p: Provider = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::NotFound)?;
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        if amount > p.free() {
            return Err(Error::BondTooSmall);
        }
        p.bond -= amount;
        keep(&env, &key, &p);
        send(&env, &provider, amount);
        Bonded {
            provider,
            url: p.url,
            bond: p.bond,
        }
        .publish(&env);
        Ok(())
    }

    /// Takes the provider off the list and gives it the whole bond. It must have no open promise.
    pub fn leave(env: Env, provider: Address) -> Result<(), Error> {
        provider.require_auth();
        let store = env.storage().persistent();
        let key = Key::Provider(provider.clone());
        let p: Provider = store.get(&key).ok_or(Error::NotFound)?;
        if p.tied > 0 {
            return Err(Error::BondTooSmall);
        }
        let last = count(&env) - 1;
        if p.place != last {
            let who: Address = store.get(&Key::At(last)).unwrap();
            let mut moved = self::provider(&env, &who).unwrap();
            moved.place = p.place;
            keep(&env, &Key::At(p.place), &who);
            keep(&env, &Key::Provider(who), &moved);
        }
        store.remove(&Key::At(last));
        store.remove(&key);
        env.storage().instance().set(&Key::Count, &last);
        if p.bond > 0 {
            send(&env, &provider, p.bond);
        }
        Left { provider }.publish(&env);
        Ok(())
    }

    /// Pays two months of storage for the contract and its code. Anybody can call it, and our provider does.
    pub fn stay(env: Env) {
        env.deployer()
            .extend_ttl(env.current_contract_address(), KEEP - DAY, KEEP);
    }

    /// The money, the bitcoin network and the price oracle that this jar was made with. They never change.
    pub fn setup(env: Env) -> Setup {
        let store = env.storage().instance();
        Setup {
            token: store.get(&Key::Token).unwrap(),
            bitcoin: store.get(&Key::Bitcoin).unwrap(),
            oracle: store.get(&Key::Oracle).unwrap(),
        }
    }

    /// What a Lightning bill says, after its signature was checked. Any contract can ask.
    pub fn read(env: Env, bill: Bytes) -> Result<Bill, BillError> {
        bill::read(&env, &bill)
    }

    /// The secret of this node's bill, if it has opened the jar. Any contract can ask. A shop knows its own secrets and could
    /// show one without being paid, so this is the shop's word, and it is worth as much to others as they trust the shop.
    pub fn receipt(env: Env, hash: BytesN<32>, node: BytesN<33>) -> Option<Receipt> {
        env.storage().persistent().get(&Key::Paid(hash, node))
    }

    pub fn get(env: Env, hash: BytesN<32>, payer: Address) -> Option<Lock> {
        env.storage().persistent().get(&Key::Lock(hash, payer))
    }

    pub fn provider(env: Env, provider: Address) -> Option<Provider> {
        self::provider(&env, &provider)
    }

    /// The list of providers, `most` of them from place `from` on.
    pub fn providers(env: Env, from: u32, most: u32) -> Vec<(Address, Provider)> {
        let mut list = Vec::new(&env);
        for n in from..from.saturating_add(most.min(50)).min(count(&env)) {
            let who: Address = env.storage().persistent().get(&Key::At(n)).unwrap();
            let p = self::provider(&env, &who).unwrap();
            list.push_back((who, p));
        }
        list
    }
}

/// A broken bill stops the call with the reader's own reason.
fn read_or_stop(env: &Env, text: &Bytes) -> Bill {
    match bill::read(env, text) {
        Ok(b) => b,
        Err(e) => panic_with_error!(env, e),
    }
}

/// Whether these dollars are at most so much more than what the shop gets, at the oracle's price.
fn fair(env: &Env, amount: i128, msat: u64, most_over: u32) -> Result<(), Error> {
    let oracle = OracleClient::new(env, &env.storage().instance().get(&Key::Oracle).unwrap());
    let p = oracle
        .lastprice(&Asset::Other(symbol_short!("BTC")))
        .ok_or(Error::NoPrice)?;
    if p.price <= 0 || p.timestamp.saturating_add(FRESH) < env.ledger().timestamp() {
        return Err(Error::NoPrice);
    }
    // One bitcoin is 10^11 thousandths of a satoshi, and a dollar on Stellar has seven decimals.
    let scale = 10i128.pow(oracle.decimals()) * 10_000;
    let worth = (msat as i128)
        .checked_mul(p.price)
        .ok_or(Error::BadAmount)?
        / scale;
    if amount.checked_mul(WHOLE).ok_or(Error::BadAmount)? > worth * (WHOLE + most_over as i128) {
        return Err(Error::TooExpensive);
    }
    Ok(())
}

fn put_in(
    env: &Env,
    payer: Address,
    payee: Address,
    amount: i128,
    hash: &BytesN<32>,
    accept_by: u64,
    refund_at: u64,
    kind: Kind,
) -> Result<(), Error> {
    if amount <= 0 {
        return Err(Error::BadAmount);
    }
    let now = env.ledger().timestamp();
    if accept_by < now + MIN_ACCEPT
        || accept_by > now + MAX_ACCEPT
        || refund_at <= accept_by
        || refund_at > now + MAX_LOCK
    {
        return Err(Error::BadDeadline);
    }
    let key = Key::Lock(hash.clone(), payer.clone());
    // After dollars came back the payer can try the same bill again, for example with another provider. A receiver's secret
    // is good for one time only, or the provider could put in less while the secret is on its way.
    let before: Option<Lock> = env.storage().persistent().get(&key);
    if before
        .is_some_and(|l| l.state != State::Returned || kind == Kind::Hold || l.kind == Kind::Hold)
    {
        return Err(Error::HashUsed);
    }
    let lock = Lock {
        payer: payer.clone(),
        payee: payee.clone(),
        amount,
        accept_by,
        refund_at,
        state: State::Waiting,
        kind,
    };
    keep(env, &key, &lock);
    money(env).transfer(&payer, env.current_contract_address(), &amount);
    let hash = hash.clone();
    match lock.kind {
        Kind::Bill(shop) => Locked {
            payee,
            hash,
            payer,
            amount,
            accept_by,
            refund_at,
            node: shop.node,
            msat: shop.msat,
        }
        .publish(env),
        Kind::Hold => Held {
            payee,
            hash,
            payer,
            amount,
            until: accept_by,
        }
        .publish(env),
    }
    Ok(())
}

/// The provider ends its part in a payment. Also says what a promise that is over already has cost it.
fn let_go(env: &Env, hash: &BytesN<32>, payer: &Address) -> Result<(Key, Lock, i128), Error> {
    let (key, lock) = load(env, hash, payer)?;
    lock.payee.require_auth();
    if lock.kind == Kind::Hold {
        return Err(Error::NotABillLock);
    }
    let extra = match lock.state {
        State::Waiting => 0,
        State::Accepted => {
            let in_time = env.ledger().timestamp() < lock.refund_at;
            settle(env, &lock, in_time);
            if in_time {
                0
            } else {
                stake(lock.amount)
            }
        }
        _ => return Err(Error::Closed),
    };
    Ok((key, lock, extra))
}

/// The part of a payment that stands behind a promise. Always at least the smallest unit, so that no promise is free.
fn stake(amount: i128) -> i128 {
    (amount * STAKE / WHOLE).max(1)
}

/// Ends a promise. A kept one frees what was tied to it, and a broken one costs it.
fn settle(env: &Env, lock: &Lock, kept: bool) {
    let mut p = provider(env, &lock.payee).unwrap();
    let s = stake(lock.amount);
    p.tied -= s;
    if !kept {
        p.bond -= s;
        p.broken += 1;
    }
    keep(env, &Key::Provider(lock.payee.clone()), &p);
}

fn paid(env: &Env, hash: &BytesN<32>, node: &BytesN<33>) -> bool {
    let key = Key::Paid(hash.clone(), node.clone());
    env.storage().persistent().has(&key)
}

/// How many providers are on the list.
fn count(env: &Env) -> u32 {
    env.storage().instance().get(&Key::Count).unwrap_or(0)
}

fn provider(env: &Env, who: &Address) -> Option<Provider> {
    env.storage().persistent().get(&Key::Provider(who.clone()))
}

fn load(env: &Env, hash: &BytesN<32>, payer: &Address) -> Result<(Key, Lock), Error> {
    let key = Key::Lock(hash.clone(), payer.clone());
    let lock = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;
    Ok((key, lock))
}

fn keep<T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, value: &T) {
    env.storage().persistent().set(key, value);
    env.storage().persistent().extend_ttl(key, KEEP / 2, KEEP);
    // Only what belongs to this contract. Its code is large and shared by everybody, and one payer must not have to pay two
    // months of rent for it. `stay` does that.
    env.deployer()
        .extend_ttl_for_contract_instance(env.current_contract_address(), KEEP / 2, KEEP);
}

fn money(env: &Env) -> token::Client<'_> {
    token::Client::new(env, &env.storage().instance().get(&Key::Token).unwrap())
}

fn send(env: &Env, to: &Address, amount: i128) {
    money(env).transfer(&env.current_contract_address(), to, &amount);
}

fn send_home(env: &Env, key: Key, mut lock: Lock, hash: BytesN<32>, extra: i128) {
    lock.state = State::Returned;
    keep(env, &key, &lock);
    let amount = lock.amount + extra;
    send(env, &lock.payer, amount);
    Returned {
        payee: lock.payee,
        hash,
        payer: lock.payer,
        amount,
        extra,
    }
    .publish(env);
}

#[cfg(test)]
mod test;
