#![no_std]
// One call locks everything, so the payer signs once.
#![allow(clippy::too_many_arguments)]
//! The jar holds a payer's dollars until a shop's own proof of payment opens it.
//!
//! A Lightning invoice carries a hash. Paying the invoice reveals the 32-byte secret behind that
//! hash, so the secret is the shop's receipt. The same hash locks the dollars here:
//!
//! 1. `lock`: the payer puts dollars in the jar under the invoice's hash.
//! 2. `accept`: the provider promises to pay the shop. Without this promise the payer is free to
//!    take the money back after a short wait.
//! 3. `claim`: whoever shows the secret sends the dollars to the provider, and only there.
//! 4. `give_back`: the provider returns the dollars at once when the shop could not be paid.
//! 5. `refund`: anyone can send the dollars back to the payer when time runs out.
//!
//! There is no owner, no fee and no way to change the code.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN, Env,
};

pub mod bill;

/// The provider has to accept between 30 seconds and one hour after the lock.
pub const MIN_ACCEPT: u64 = 30;
pub const MAX_ACCEPT: u64 = 3_600;
/// Money never stays locked for more than seven days.
pub const MAX_LOCK: u64 = 7 * 86_400;

const DAY: u32 = 17_280;
const KEEP: u32 = 60 * DAY;

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum State {
    /// The dollars are in the jar and the provider has not answered yet.
    Waiting = 0,
    /// The provider promised to pay the shop.
    Accepted = 1,
    /// The secret was shown and the provider was repaid.
    Paid = 2,
    /// The dollars went back to the payer.
    Returned = 3,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Lock {
    pub payer: Address,
    pub payee: Address,
    pub token: Address,
    pub amount: i128,
    /// After this moment the payer can leave, unless the provider has accepted.
    pub accept_by: u64,
    /// After this moment the payer can always leave.
    pub refund_at: u64,
    pub state: State,
}

#[contracttype]
enum Key {
    Lock(BytesN<32>),
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    /// The amount must be above zero.
    BadAmount = 1,
    /// The two deadlines are too short, too long or in the wrong order.
    BadDeadline = 2,
    /// This hash was used before. A used secret is public, so it can never hold money again.
    HashUsed = 3,
    /// Nothing is locked under this hash.
    NotFound = 4,
    /// The dollars already left the jar.
    Closed = 5,
    /// The secret does not fit the lock.
    WrongSecret = 6,
    /// Too late for this step.
    TooLate = 7,
    /// Too early to take the money back.
    TooEarly = 8,
}

#[contractevent]
pub struct Locked {
    #[topic]
    pub payee: Address,
    #[topic]
    pub hash: BytesN<32>,
    pub payer: Address,
    pub token: Address,
    pub amount: i128,
    pub accept_by: u64,
    pub refund_at: u64,
}

#[contractevent]
pub struct Accepted {
    #[topic]
    pub payee: Address,
    #[topic]
    pub hash: BytesN<32>,
}

#[contractevent]
pub struct Claimed {
    #[topic]
    pub payee: Address,
    #[topic]
    pub hash: BytesN<32>,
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
}

#[contract]
pub struct Jar;

#[contractimpl]
impl Jar {
    /// Puts the payer's dollars in the jar. The hash is the invoice's payment hash.
    pub fn lock(
        env: Env,
        payer: Address,
        payee: Address,
        token: Address,
        amount: i128,
        hash: BytesN<32>,
        accept_by: u64,
        refund_at: u64,
    ) -> Result<(), Error> {
        payer.require_auth();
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
        let key = Key::Lock(hash.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::HashUsed);
        }
        let lock = Lock {
            payer: payer.clone(),
            payee: payee.clone(),
            token: token.clone(),
            amount,
            accept_by,
            refund_at,
            state: State::Waiting,
        };
        save(&env, &key, &lock);
        token::Client::new(&env, &token).transfer(&payer, env.current_contract_address(), &amount);
        Locked {
            payee,
            hash,
            payer,
            token,
            amount,
            accept_by,
            refund_at,
        }
        .publish(&env);
        Ok(())
    }

    /// The provider promises to pay the shop. It must do this before it sends anything.
    pub fn accept(env: Env, hash: BytesN<32>) -> Result<(), Error> {
        let (key, mut lock) = load(&env, &hash)?;
        lock.payee.require_auth();
        if lock.state != State::Waiting {
            return Err(Error::Closed);
        }
        if env.ledger().timestamp() >= lock.accept_by {
            return Err(Error::TooLate);
        }
        lock.state = State::Accepted;
        save(&env, &key, &lock);
        Accepted {
            payee: lock.payee,
            hash,
        }
        .publish(&env);
        Ok(())
    }

    /// Opens the jar with the shop's secret. Anyone can call it, but only the provider is paid.
    pub fn claim(env: Env, secret: BytesN<32>) -> Result<(), Error> {
        let hash = env.crypto().sha256(&secret.clone().into()).to_bytes();
        let (key, mut lock) = load(&env, &hash).map_err(|_| Error::WrongSecret)?;
        let deadline = match lock.state {
            State::Waiting => lock.accept_by,
            State::Accepted => lock.refund_at,
            _ => return Err(Error::Closed),
        };
        if env.ledger().timestamp() >= deadline {
            return Err(Error::TooLate);
        }
        lock.state = State::Paid;
        save(&env, &key, &lock);
        pay_out(&env, &lock, &lock.payee);
        Claimed {
            payee: lock.payee,
            hash,
            secret,
            amount: lock.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// The provider could not pay the shop, so it returns the dollars without any wait.
    pub fn give_back(env: Env, hash: BytesN<32>) -> Result<(), Error> {
        let (key, lock) = load(&env, &hash)?;
        lock.payee.require_auth();
        if !is_open(&lock) {
            return Err(Error::Closed);
        }
        send_home(&env, key, lock, hash);
        Ok(())
    }

    /// Time ran out. Anyone can call it, and the dollars can only go to the payer.
    pub fn refund(env: Env, hash: BytesN<32>) -> Result<(), Error> {
        let (key, lock) = load(&env, &hash)?;
        let opens = match lock.state {
            State::Waiting => lock.accept_by,
            State::Accepted => lock.refund_at,
            _ => return Err(Error::Closed),
        };
        if env.ledger().timestamp() < opens {
            return Err(Error::TooEarly);
        }
        send_home(&env, key, lock, hash);
        Ok(())
    }

    /// What a Lightning bill says, after its signature was checked.
    pub fn read(env: Env, text: soroban_sdk::Bytes) -> Result<bill::Bill, bill::BillError> {
        bill::read(&env, &text)
    }

    pub fn get(env: Env, hash: BytesN<32>) -> Option<Lock> {
        env.storage().persistent().get(&Key::Lock(hash))
    }
}

fn is_open(lock: &Lock) -> bool {
    matches!(lock.state, State::Waiting | State::Accepted)
}

fn load(env: &Env, hash: &BytesN<32>) -> Result<(Key, Lock), Error> {
    let key = Key::Lock(hash.clone());
    let lock = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotFound)?;
    Ok((key, lock))
}

fn save(env: &Env, key: &Key, lock: &Lock) {
    env.storage().persistent().set(key, lock);
    env.storage().persistent().extend_ttl(key, KEEP / 2, KEEP);
    env.storage().instance().extend_ttl(KEEP / 2, KEEP);
}

fn pay_out(env: &Env, lock: &Lock, to: &Address) {
    token::Client::new(env, &lock.token).transfer(
        &env.current_contract_address(),
        to,
        &lock.amount,
    );
}

fn send_home(env: &Env, key: Key, mut lock: Lock, hash: BytesN<32>) {
    lock.state = State::Returned;
    save(env, &key, &lock);
    pay_out(env, &lock, &lock.payer);
    Returned {
        payee: lock.payee,
        hash,
        payer: lock.payer,
        amount: lock.amount,
    }
    .publish(env);
}

#[cfg(test)]
mod test;
