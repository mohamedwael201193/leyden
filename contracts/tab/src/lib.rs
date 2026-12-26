#![no_std]
//! A tab: dollars once, and then as many small Lightning purchases as they are good for.
//!
//! One payment through the jar takes some seconds, three transactions and nearly a cent of network fees. That is right for a
//! coffee, and far too much for something that costs a cent itself. So a payer puts dollars on a tab with one provider and
//! names a key. After that nothing touches the ledger until the tab is closed:
//!
//! 1. The key signs a voucher: "I have spent this much so far, and this much more if you show the secret behind this hash."
//!    The hash is the one in the shop's Lightning bill.
//! 2. The provider pays the bill. The shop's node gives out the secret for it, so now the voucher is worth its full amount.
//!    A provider that does not pay has no secret, and its voucher is worth nothing more than the one before.
//! 3. The provider hands the secret over. It is the shop's receipt, and the next voucher counts that purchase as spent.
//!
//! So a tab is with one provider, and its dollars reach every shop on Lightning. It is the first hop of a Lightning payment,
//! made of a Stellar contract. The purchases go one after the other: the next voucher needs the secret of the one before.
//!
//! What can go wrong, and what then happens:
//!
//! * The provider never comes: `refund` sends everything back when the time is over. A payer who does not want to wait says
//!   `hurry` and waits one hour.
//! * The shop holds a payment back until the tab is over, together with the payer, to get the dollars and the bitcoin. That
//!   is why `close` keeps the last purchase in here for two days when its secret is not known yet. `claim` brings the secret
//!   later, `give_back` says that the shop did not take the payment.
//! * The payer's account takes no dollars. The provider is paid all the same, and the rest waits here.
//!
//! The contract never sees the bills of a tab, only their hashes. The payer's own program has to read each bill before it
//! signs for it. There is no owner, no fee and no way to change the code.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Bytes,
    BytesN, Env,
};

/// A tab lasts at least an hour. This is also what a provider gets when the payer wants the rest back at once.
pub const SHORTEST: u64 = 3_600;
/// Dollars never stay on a tab for more than thirty days without the payer being able to take them.
pub const LONGEST: u64 = 30 * 86_400;
/// A Lightning payment that has started ends within this time. Until then its dollars stay here.
pub const HELD: u64 = 2 * 86_400;
/// The first bytes of every voucher, so that its signature is good for nothing else.
pub const WORDS: &[u8] = b"Leyden tab, voucher 1";

const DAY: u32 = 17_280;
const KEEP: u32 = 60 * DAY;

/// A tab is found by the key that signs its vouchers, so every key opens one tab and never a second.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Tab {
    pub payer: Address,
    pub provider: Address,
    /// Everything that is still in here.
    pub amount: i128,
    /// While it is open: from this moment the payer can take everything back, so the provider closes before.
    /// Afterwards: from this moment the payer can also take the part that waits for its secret.
    pub until: u64,
    pub open: bool,
    /// The part that belongs to the provider as soon as it shows the secret behind `hash`.
    pub held: i128,
    pub hash: BytesN<32>,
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
    pub signature: BytesN<64>,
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
    /// The tab is closed, or nothing of it is left here.
    Closed = 84,
    /// It is too early for the payer to take these dollars.
    TooEarly = 85,
    /// The voucher is for more than what is on the tab.
    TooMuch = 86,
    /// This secret does not belong to the hash in the voucher.
    WrongSecret = 87,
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

/// The payer wants the rest back, and the provider has to close before this moment.
#[contractevent]
pub struct Hurried {
    #[topic]
    pub provider: Address,
    #[topic]
    pub id: BytesN<32>,
    pub until: u64,
}

/// The whole tab in one line: how many purchases, what they cost, what went back to the payer, what waits here because the
/// payer's account did not take it, and what waits for its secret.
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
    pub owed: i128,
    pub held: i128,
    /// The receipt for the last purchase, for a payer whom the provider has not told.
    pub secret: Option<BytesN<32>>,
}

/// The secret of the last purchase came after the tab was closed.
#[contractevent]
pub struct Claimed {
    #[topic]
    pub provider: Address,
    #[topic]
    pub id: BytesN<32>,
    pub amount: i128,
    pub secret: BytesN<32>,
}

/// Dollars that went back to the payer in a transaction of their own.
#[contractevent]
pub struct Returned {
    #[topic]
    pub payer: Address,
    #[topic]
    pub id: BytesN<32>,
    pub amount: i128,
}

#[contract]
pub struct TabContract;

#[contractimpl]
impl TabContract {
    /// `token` is the only money on any tab here.
    pub fn __constructor(env: Env, token: Address) {
        env.storage().instance().set(&Key::Token, &token);
    }

    /// Puts dollars on a tab with this provider. From now on `key` (Ed25519) can spend them there, and nowhere else.
    pub fn open(
        env: Env,
        payer: Address,
        provider: Address,
        key: BytesN<32>,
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
        // Also after it was closed. An old voucher of the same key must never be worth anything again.
        if env.storage().persistent().has(&Key::Tab(key.clone())) {
            return Err(Error::KeyUsed);
        }
        let tab = Tab {
            payer: payer.clone(),
            provider: provider.clone(),
            amount,
            until,
            open: true,
            held: 0,
            hash: BytesN::from_array(&env, &[0; 32]),
        };
        keep(&env, &key, &tab);
        money(&env).transfer(&payer, env.current_contract_address(), &amount);
        Opened {
            provider,
            id: key,
            payer,
            amount,
            until,
        }
        .publish(&env);
        Ok(())
    }

    /// The provider takes what the last voucher says, and the payer gets the rest. Without a voucher everything goes back.
    ///
    /// Without the secret of the last purchase its dollars stay here for two days, because the shop may still take the
    /// payment. Only the provider can close a tab. Anybody else could bring an old voucher that is worth less.
    pub fn close(
        env: Env,
        id: BytesN<32>,
        voucher: Option<Voucher>,
        secret: Option<BytesN<32>>,
    ) -> Result<(), Error> {
        let mut tab = load(&env, &id)?;
        tab.provider.require_auth();
        if !tab.open {
            return Err(Error::Closed);
        }
        let (mut count, mut spent) = (0, 0);
        if let Some(v) = voucher {
            let text = words(&env, &id, v.spent, v.count, v.more, &v.hash);
            env.crypto().ed25519_verify(&id, &text, &v.signature);
            if v.spent < 0 || v.more < 0 {
                return Err(Error::BadAmount);
            }
            if v.spent.checked_add(v.more).ok_or(Error::TooMuch)? > tab.amount {
                return Err(Error::TooMuch);
            }
            (count, spent) = (v.count, v.spent);
            if let Some(s) = &secret {
                fits(&env, s, &v.hash)?;
                (count, spent) = (count.saturating_add(1), spent + v.more);
            } else {
                (tab.held, tab.hash) = (v.more, v.hash);
            }
        } else if secret.is_some() {
            // There is no purchase that it could belong to.
            return Err(Error::WrongSecret);
        }
        if spent > 0 {
            money(&env).transfer(&env.current_contract_address(), &tab.provider, &spent);
        }
        let (mut back, mut owed) = (0, tab.amount - spent - tab.held);
        tab.amount -= spent;
        tab.open = false;
        tab.until = env.ledger().timestamp() + HELD;
        // An account that takes no dollars must not stop the provider from being paid. Then they wait here.
        if owed > 0
            && money(&env)
                .try_transfer(&env.current_contract_address(), &tab.payer, &owed)
                .is_ok()
        {
            tab.amount -= owed;
            (back, owed) = (owed, 0);
        }
        keep(&env, &id, &tab);
        Settled {
            provider: tab.provider,
            id,
            payer: tab.payer,
            count,
            spent,
            back,
            owed,
            held: tab.held,
            secret,
        }
        .publish(&env);
        Ok(())
    }

    /// The secret of the last purchase came after the tab was closed. The dollars go to the provider, whoever sends this.
    pub fn claim(env: Env, id: BytesN<32>, secret: BytesN<32>) -> Result<(), Error> {
        let mut tab = load(&env, &id)?;
        if tab.held == 0 {
            return Err(Error::Closed);
        }
        fits(&env, &secret, &tab.hash)?;
        let amount = tab.held;
        tab.amount -= amount;
        tab.held = 0;
        keep(&env, &id, &tab);
        money(&env).transfer(&env.current_contract_address(), &tab.provider, &amount);
        Claimed {
            provider: tab.provider,
            id,
            amount,
            secret,
        }
        .publish(&env);
        Ok(())
    }

    /// The provider says that the shop did not take the last payment. Then its dollars need not wait for two days.
    pub fn give_back(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let mut tab = load(&env, &id)?;
        tab.provider.require_auth();
        if tab.held == 0 {
            return Err(Error::Closed);
        }
        tab.held = 0;
        keep(&env, &id, &tab);
        Self::refund(env, id)
    }

    /// The payer wants the rest back now. The provider has one more hour to close the tab with what it has earned.
    pub fn hurry(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let mut tab = load(&env, &id)?;
        tab.payer.require_auth();
        if !tab.open {
            return Err(Error::Closed);
        }
        tab.until = tab.until.min(env.ledger().timestamp() + SHORTEST);
        keep(&env, &id, &tab);
        Hurried {
            provider: tab.provider,
            id,
            until: tab.until,
        }
        .publish(&env);
        Ok(())
    }

    /// What belongs to the payer goes back: everything when the time is over, and before that what only waits here because
    /// the account did not take it. Anybody can send this.
    pub fn refund(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let mut tab = load(&env, &id)?;
        if tab.amount == 0 {
            return Err(Error::Closed);
        }
        let late = env.ledger().timestamp() >= tab.until;
        let amount = match (late, tab.open) {
            (true, _) => tab.amount,
            (false, false) if tab.amount > tab.held => tab.amount - tab.held,
            (false, _) => return Err(Error::TooEarly),
        };
        tab.amount -= amount;
        tab.held = tab.held.min(tab.amount);
        tab.open = false;
        keep(&env, &id, &tab);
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

fn fits(env: &Env, secret: &BytesN<32>, hash: &BytesN<32>) -> Result<(), Error> {
    if env.crypto().sha256(secret.as_ref()).to_bytes() == *hash {
        Ok(())
    } else {
        Err(Error::WrongSecret)
    }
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

fn load(env: &Env, id: &BytesN<32>) -> Result<Tab, Error> {
    let tab = env.storage().persistent().get(&Key::Tab(id.clone()));
    tab.ok_or(Error::NotFound)
}

fn keep(env: &Env, id: &BytesN<32>, tab: &Tab) {
    let key = Key::Tab(id.clone());
    env.storage().persistent().set(&key, tab);
    env.storage().persistent().extend_ttl(&key, KEEP / 2, KEEP);
    env.deployer()
        .extend_ttl_for_contract_instance(env.current_contract_address(), KEEP / 2, KEEP);
}

fn money(env: &Env) -> token::Client<'_> {
    token::Client::new(env, &env.storage().instance().get(&Key::Token).unwrap())
}

#[cfg(test)]
mod test;
