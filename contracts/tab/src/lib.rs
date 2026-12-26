#![no_std]
//! A tab: dollars once, and then as many small Lightning purchases as they are good for.
//!
//! One payment through the jar takes some seconds and two transactions. That is right for a coffee and far too much for
//! something that costs a cent. So a payer puts dollars on a tab with one provider and names a key. After that nothing
//! touches the ledger until the tab is closed:
//!
//! 1. The key signs a voucher: "I have spent this much so far, and this much more if you show the secret behind this hash."
//!    The hash is the one in the shop's Lightning bill.
//! 2. The provider pays the bill. The shop's node gives out the secret for it, so now the voucher is worth its full amount.
//!    A provider that does not pay has no secret, and its voucher is worth nothing more than the one before.
//! 3. The provider hands the secret over. It is the shop's receipt, and the next voucher counts that purchase as spent.
//!
//! Whoever stops at any point can take nothing that the other side has not agreed to. `close` pays the provider what the best
//! voucher says and sends the rest back, in one transaction. A payer who does not want to wait says `hurry`, and has the
//! dollars an hour later even if the provider never comes: `refund` sends everything back.
//!
//! So a tab is with one provider, and its dollars reach every shop on Lightning. It is the first hop of a Lightning payment,
//! made of a Stellar contract.
//!
//! **The key may be quantum-safe.** An ML-DSA signature with its key is 5,261 bytes long, more than fifty times as much as the
//! usual one. Nobody would send that along with a payment of a cent. A tab needs only one of them on the ledger, whether it
//! was one purchase or a thousand. The lock on each purchase is SHA-256 and rests on no signature at all.
//!
//! There is no owner, no fee and no way to change the code.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Bytes,
    BytesN, Env,
};

/// A tab lasts at least an hour. This is also what a provider gets when the payer wants the rest back at once.
pub const SHORTEST: u64 = 3_600;
/// Dollars never stay on a tab for more than thirty days without the payer being able to take them.
pub const LONGEST: u64 = 30 * 86_400;
/// The first bytes of every voucher, so that its signature is good for nothing else.
pub const WORDS: &[u8] = b"Leyden tab, voucher 1";

const DAY: u32 = 17_280;
const KEEP: u32 = 60 * DAY;

/// Who signs the vouchers. A tab is found by these 32 bytes, so every key opens one tab and never a second.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Signer {
    /// The usual kind on Stellar.
    Ed25519(BytesN<32>),
    /// SHA-256 of an ML-DSA-65 public key (FIPS 204). The long key itself is shown only when the tab is closed.
    MlDsa65(BytesN<32>),
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum State {
    Open = 0,
    /// Everybody has their dollars.
    Closed = 1,
    /// The provider is paid, and the rest waits here because the payer's account did not take it.
    Owed = 2,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Tab {
    pub payer: Address,
    pub provider: Address,
    pub signer: Signer,
    /// What is still in here.
    pub amount: i128,
    /// From this moment the payer can take everything back. A provider closes before.
    pub until: u64,
    pub state: State,
}

/// What the payer's key has signed last. It is worth `spent`, and `more` on top of that with the shop's secret.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Voucher {
    /// Everything that was bought before, and how many purchases it was.
    pub spent: i128,
    pub count: u32,
    /// What the purchase of this voucher costs, and the hash in the shop's bill.
    pub more: i128,
    pub hash: BytesN<32>,
    /// 64 bytes, or 3,309 from a quantum-safe key.
    pub signature: Bytes,
    /// Only for a quantum-safe key, 1,952 bytes. The usual kind is known from the start.
    pub public_key: Bytes,
}

#[contracttype]
enum Key {
    Token,
    Tab(BytesN<32>),
}

/// The numbers begin at 80, so that no wallet mixes them up with those of the jar, the allowance or the dollar.
#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    /// The amount must be above zero.
    BadAmount = 80,
    /// The tab would be too short or too long.
    BadTime = 81,
    /// This key has had a tab already.
    KeyUsed = 82,
    NotFound = 83,
    /// The dollars have left this tab.
    Closed = 84,
    /// The provider still has time to close it.
    TooEarly = 85,
    /// The voucher is for more than what is on the tab.
    TooMuch = 86,
    /// The key or the signature has the wrong length, or it is another key.
    WrongKey = 87,
    /// This secret does not belong to the hash in the voucher.
    WrongSecret = 88,
}

#[contractevent]
pub struct Opened {
    #[topic]
    pub provider: Address,
    #[topic]
    pub id: BytesN<32>,
    pub payer: Address,
    pub amount: i128,
    pub until: u64,
}

/// The whole tab in one line: how many purchases, what they cost, and what went back.
#[contractevent]
pub struct Settled {
    #[topic]
    pub provider: Address,
    #[topic]
    pub id: BytesN<32>,
    pub payer: Address,
    pub count: u32,
    pub spent: i128,
    pub back: i128,
}

/// Dollars that the payer's account did not take at first, or that nobody has asked for in time.
#[contractevent]
pub struct Returned {
    #[topic]
    pub payer: Address,
    #[topic]
    pub id: BytesN<32>,
    pub amount: i128,
}

/// The payer wants the rest back, and the provider has to close before this moment.
#[contractevent]
pub struct Hurried {
    #[topic]
    pub provider: Address,
    #[topic]
    pub id: BytesN<32>,
    pub until: u64,
}

#[contract]
pub struct TabContract;

#[contractimpl]
impl TabContract {
    /// `token` is the only money on any tab here.
    pub fn __constructor(env: Env, token: Address) {
        env.storage().instance().set(&Key::Token, &token);
    }

    /// Puts dollars on a tab with this provider. From now on `signer` can spend them there, and nowhere else.
    pub fn open(
        env: Env,
        payer: Address,
        provider: Address,
        signer: Signer,
        amount: i128,
        until: u64,
    ) -> Result<(), Error> {
        payer.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let now = env.ledger().timestamp();
        if until < now + SHORTEST || until > now + LONGEST {
            return Err(Error::BadTime);
        }
        let id = id_of(&signer);
        let key = Key::Tab(id.clone());
        // Also after it was closed. An old voucher of the same key must never be worth anything again.
        if env.storage().persistent().has(&key) {
            return Err(Error::KeyUsed);
        }
        keep(
            &env,
            &key,
            &Tab {
                payer: payer.clone(),
                provider: provider.clone(),
                signer,
                amount,
                until,
                state: State::Open,
            },
        );
        money(&env).transfer(&payer, env.current_contract_address(), &amount);
        Opened {
            provider,
            id,
            payer,
            amount,
            until,
        }
        .publish(&env);
        Ok(())
    }

    /// The provider takes what the last voucher says, and the payer gets the rest. Without a voucher everything goes back.
    ///
    /// Only the provider can close a tab with a voucher. Anybody else could bring an old one that is worth less.
    pub fn close(
        env: Env,
        id: BytesN<32>,
        voucher: Option<Voucher>,
        secret: Option<BytesN<32>>,
    ) -> Result<(), Error> {
        let (key, mut tab) = load(&env, &id)?;
        tab.provider.require_auth();
        if tab.state != State::Open {
            return Err(Error::Closed);
        }
        let (count, spent) = match &voucher {
            None => (0, 0),
            Some(v) => worth(&env, &id, &tab, v, secret)?,
        };
        if spent > 0 {
            money(&env).transfer(&env.current_contract_address(), &tab.provider, &spent);
        }
        let back = tab.amount - spent;
        tab.amount = back;
        tab.state = State::Closed;
        // An account that takes no dollars must not stop the provider from being paid.
        let took = back == 0
            || money(&env)
                .try_transfer(&env.current_contract_address(), &tab.payer, &back)
                .is_ok();
        if took {
            tab.amount = 0;
        } else {
            tab.state = State::Owed;
        }
        keep(&env, &key, &tab);
        Settled {
            provider: tab.provider,
            id,
            payer: tab.payer,
            count,
            spent,
            back,
        }
        .publish(&env);
        Ok(())
    }

    /// The payer wants the rest back now. The provider has one more hour to close the tab with what it has earned.
    pub fn hurry(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let (key, mut tab) = load(&env, &id)?;
        tab.payer.require_auth();
        if tab.state != State::Open {
            return Err(Error::Closed);
        }
        tab.until = tab.until.min(env.ledger().timestamp() + SHORTEST);
        keep(&env, &key, &tab);
        Hurried {
            provider: tab.provider,
            id,
            until: tab.until,
        }
        .publish(&env);
        Ok(())
    }

    /// Everything goes back to the payer, when the time is over or when it only waits here. Anybody can send it.
    pub fn refund(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let (key, mut tab) = load(&env, &id)?;
        match tab.state {
            State::Closed => return Err(Error::Closed),
            State::Open if env.ledger().timestamp() < tab.until => return Err(Error::TooEarly),
            State::Open | State::Owed => {}
        }
        let amount = tab.amount;
        tab.amount = 0;
        tab.state = State::Closed;
        keep(&env, &key, &tab);
        money(&env).transfer(&env.current_contract_address(), &tab.payer, &amount);
        Returned {
            payer: tab.payer,
            id,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// The bytes that a voucher's key has to sign. A wallet can compare them with its own.
    pub fn words(
        env: Env,
        id: BytesN<32>,
        spent: i128,
        count: u32,
        more: i128,
        hash: BytesN<32>,
    ) -> Bytes {
        words(&env, &id, spent, count, more, &hash)
    }

    pub fn get(env: Env, id: BytesN<32>) -> Option<Tab> {
        env.storage().persistent().get(&Key::Tab(id))
    }

    pub fn token(env: Env) -> Address {
        env.storage().instance().get(&Key::Token).unwrap()
    }

    /// Pays two months of storage for the contract and its code. Anybody can call it.
    pub fn stay(env: Env) {
        env.deployer()
            .extend_ttl(env.current_contract_address(), KEEP - DAY, KEEP);
    }
}

/// How many purchases a voucher proves, and what they cost together. A wrong signature ends the whole call.
fn worth(
    env: &Env,
    id: &BytesN<32>,
    tab: &Tab,
    v: &Voucher,
    secret: Option<BytesN<32>>,
) -> Result<(u32, i128), Error> {
    let text = words(env, id, v.spent, v.count, v.more, &v.hash);
    match &tab.signer {
        Signer::Ed25519(key) => {
            let signature = exactly(&v.signature)?;
            env.crypto().ed25519_verify(key, &text, &signature);
        }
        Signer::MlDsa65(hash) => {
            if env.crypto().sha256(&v.public_key).to_bytes() != *hash {
                return Err(Error::WrongKey);
            }
            let (key, signature) = (exactly(&v.public_key)?, exactly(&v.signature)?);
            env.crypto()
                .ml_dsa_65_verify(&key, &text, &signature, &Bytes::new(env));
        }
    }
    if v.spent < 0 || v.more < 0 {
        return Err(Error::BadAmount);
    }
    let (count, spent) = match secret {
        None => (v.count, v.spent),
        Some(s) if env.crypto().sha256(s.as_ref()).to_bytes() == v.hash => (
            v.count.saturating_add(1),
            v.spent.checked_add(v.more).ok_or(Error::TooMuch)?,
        ),
        Some(_) => return Err(Error::WrongSecret),
    };
    if spent > tab.amount {
        return Err(Error::TooMuch);
    }
    Ok((count, spent))
}

/// A voucher names the network, this contract and the tab, so it is worth nothing anywhere else. Every part has a fixed
/// length, so no two vouchers have the same words.
fn words(
    env: &Env,
    id: &BytesN<32>,
    spent: i128,
    count: u32,
    more: i128,
    hash: &BytesN<32>,
) -> Bytes {
    let mut text = Bytes::from_slice(env, WORDS);
    text.append(&env.ledger().network_id().into());
    // As people write it: C and 55 more letters.
    let mut me = [0u8; 56];
    env.current_contract_address()
        .to_string()
        .copy_into_slice(&mut me);
    text.extend_from_array(&me);
    text.append(&id.clone().into());
    text.extend_from_array(&spent.to_be_bytes());
    text.extend_from_array(&count.to_be_bytes());
    text.extend_from_array(&more.to_be_bytes());
    text.append(&hash.clone().into());
    text
}

fn id_of(signer: &Signer) -> BytesN<32> {
    match signer {
        Signer::Ed25519(k) | Signer::MlDsa65(k) => k.clone(),
    }
}

fn exactly<const N: usize>(b: &Bytes) -> Result<BytesN<N>, Error> {
    BytesN::try_from(b).map_err(|_| Error::WrongKey)
}

fn load(env: &Env, id: &BytesN<32>) -> Result<(Key, Tab), Error> {
    let key = Key::Tab(id.clone());
    let tab = env.storage().persistent().get(&key);
    Ok((key, tab.ok_or(Error::NotFound)?))
}

fn keep(env: &Env, key: &Key, tab: &Tab) {
    env.storage().persistent().set(key, tab);
    env.storage().persistent().extend_ttl(key, KEEP / 2, KEEP);
    env.deployer()
        .extend_ttl_for_contract_instance(env.current_contract_address(), KEEP / 2, KEEP);
}

fn money(env: &Env) -> token::Client<'_> {
    token::Client::new(env, &env.storage().instance().get(&Key::Token).unwrap())
}

#[cfg(test)]
mod test;
