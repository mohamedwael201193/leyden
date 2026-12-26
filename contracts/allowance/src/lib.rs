#![no_std]
//! An allowance: a key that can pay Lightning bills from your account, up to a limit, and can do nothing else.
//!
//! You give it to a program, a colleague or a child. It cannot send your dollars to anybody. All it can do is hand a bill
//! to the jar, and the jar pays dollars out only for the secret of exactly that bill. If you name shops, only bills that
//! their own Lightning nodes have signed are paid.
//!
//! This is a policy for OpenZeppelin's smart accounts, the kind that opens with a fingerprint. The account asks it before
//! every step that the key wants to take. The policy reads the bill itself, so it knows who is paid and what, from the
//! shop's own signature and not from what the key says.
//!
//! What a stolen key can cost you is the limit, again in every period until you take the key away: without a list of shops
//! it can pay a bill of its own. A list names Lightning nodes. A shop that uses a wallet service shares its node with everybody there.
//!
//! It also checks the signatures of the keys themselves (Ed25519, the kind that every Stellar account has), so an account
//! needs no other contract for an allowance. It holds no money and has no owner.

use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    symbol_short, Address, Bytes, BytesN, Env, String, TryFromVal, Val, Vec,
};

/// The jar's own reader of bills, the same file.
#[path = "../../jar/src/bill.rs"]
pub mod bill;

const DAY: u32 = 17_280;
const KEEP: u32 = 60 * DAY;
/// No list of shops is longer than this.
const MOST_SHOPS: u32 = 20;

// --- what the account tells its policies (stellar-accounts 0.8.0)

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Signer {
    Delegated(Address),
    External(Address, Bytes),
}
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ContextRuleType {
    Default,
    CallContract(Address),
    CreateContract(BytesN<32>),
    CreateContractExternalRef(Address, String),
}
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ContextRule {
    pub id: u32,
    pub context_type: ContextRuleType,
    pub name: String,
    pub signers: Vec<Signer>,
    pub signer_ids: Vec<u32>,
    pub policies: Vec<Address>,
    pub policy_ids: Vec<u32>,
    pub valid_until: Option<u32>,
}

// --- what the jar says

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Setup {
    pub token: Address,
    pub bitcoin: u32,
    pub oracle: Address,
}
#[contractclient(name = "JarClient")]
pub trait Jar {
    fn setup(env: Env) -> Setup;
}

// --- the allowance

/// What the owner of the account allows.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Terms {
    /// The contract that pays bills. The key can talk to no other.
    pub jar: Address,
    /// The most that may go in one period, in the smallest unit of the jar's token.
    pub limit: i128,
    /// Seconds. A period begins with its first payment.
    pub period: u64,
    /// The most that a price may be above the market, in hundredths of a percent. The jar checks it.
    pub most_over: u32,
    /// The Lightning nodes that may be paid. An empty list allows every shop.
    pub shops: Vec<BytesN<33>>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct State {
    pub terms: Terms,
    pub token: Address,
    pub began: u64,
    pub spent: i128,
    /// What the jar may take for the bill that was just approved, and the permission in which that bill was signed.
    pub due: i128,
    pub due_in: Option<BytesN<32>>,
}

#[contracttype]
enum Key {
    Of(Address, u32),
    /// The permission that this public key has signed last. An account asks for the signature first and then, in the same
    /// breath, for our opinion, so in `enforce` it is always the one that everything is about.
    Signed(BytesN<32>),
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    /// The limit, the period, the price or the list of shops makes no sense.
    BadTerms = 60,
    /// This rule has no allowance, or it has one already.
    NotFound = 61,
    AlreadyThere = 62,
    /// The key of the allowance has not signed.
    NotSigned = 63,
    /// An allowance pays bills. It does nothing else.
    OnlyBills = 64,
    /// The bill was signed by a node that is not on the list.
    OtherShop = 65,
    /// More than what is left in this period.
    OverLimit = 66,
    /// The price has to be checked against the market, with no more on top than the owner allows.
    PriceNotChecked = 67,
    /// This is no Lightning bill.
    BadBill = 68,
}

#[contractevent]
pub struct Allowed {
    #[topic]
    pub account: Address,
    pub rule: u32,
    pub limit: i128,
    pub period: u64,
}
#[contractevent]
pub struct Spent {
    #[topic]
    pub account: Address,
    #[topic]
    pub hash: BytesN<32>,
    pub rule: u32,
    pub node: BytesN<33>,
    pub amount: i128,
    /// What is left in this period.
    pub left: i128,
}
#[contractevent]
pub struct Ended {
    #[topic]
    pub account: Address,
    pub rule: u32,
}

#[contract]
pub struct Allowance;

#[contractimpl]
impl Allowance {
    /// The account gives an allowance to the keys of a rule.
    pub fn install(
        env: Env,
        install_params: Terms,
        context_rule: ContextRule,
        smart_account: Address,
    ) -> Result<(), Error> {
        smart_account.require_auth();
        let t = install_params;
        if t.limit <= 0 || t.period == 0 || t.most_over == 0 || t.shops.len() > MOST_SHOPS {
            return Err(Error::BadTerms);
        }
        let key = Key::Of(smart_account.clone(), context_rule.id);
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyThere);
        }
        let token = JarClient::new(&env, &t.jar).setup().token;
        Allowed {
            account: smart_account,
            rule: context_rule.id,
            limit: t.limit,
            period: t.period,
        }
        .publish(&env);
        save(
            &env,
            &key,
            &State {
                terms: t,
                token,
                began: 0,
                spent: 0,
                due: 0,
                due_in: None,
            },
        );
        Ok(())
    }

    /// The account asks before every step that a key of this rule wants to take. Paying a bill has two of them: the call of
    /// the jar, and inside it the transfer of exactly those dollars to the jar.
    pub fn enforce(
        env: Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) -> Result<(), Error> {
        smart_account.require_auth();
        let key = Key::Of(smart_account.clone(), context_rule.id);
        let mut s = load(&env, &key)?;
        let permission = signed_now(&env, &authenticated_signers)?;
        let Context::Contract(ContractContext {
            contract,
            fn_name,
            args,
        }) = context
        else {
            return Err(Error::OnlyBills);
        };
        if contract == s.terms.jar && fn_name == symbol_short!("pay") {
            // payer, provider, amount, bill, accept_by, refund_at, most_over
            let payer: Address = arg(&env, &args, 0)?;
            let amount: i128 = arg(&env, &args, 2)?;
            let text: Bytes = arg(&env, &args, 3)?;
            let most_over: u32 = arg(&env, &args, 6)?;
            if payer != smart_account || amount <= 0 {
                return Err(Error::OnlyBills);
            }
            if most_over == 0 || most_over > s.terms.most_over {
                return Err(Error::PriceNotChecked);
            }
            // The jar cannot be asked while it waits. The same code reads the bill here.
            let bill = bill::read(&env, &text).map_err(|_| Error::BadBill)?;
            if !s.terms.shops.is_empty() && !s.terms.shops.contains(&bill.node) {
                return Err(Error::OtherShop);
            }
            let now = env.ledger().timestamp();
            if now >= s.began.saturating_add(s.terms.period) {
                s.began = now;
                s.spent = 0;
            }
            if amount > s.terms.limit - s.spent {
                return Err(Error::OverLimit);
            }
            s.spent += amount;
            s.due = amount;
            s.due_in = Some(permission);
            Spent {
                account: smart_account,
                hash: bill.hash,
                rule: context_rule.id,
                node: bill.node,
                amount,
                left: s.terms.limit - s.spent,
            }
            .publish(&env);
        } else if contract == s.token && fn_name == symbol_short!("transfer") {
            let from: Address = arg(&env, &args, 0)?;
            let to: Address = arg(&env, &args, 1)?;
            let amount: i128 = arg(&env, &args, 2)?;
            // A transfer on its own would only throw the dollars away. So it has to be signed in one piece with its bill,
            // and then it can happen nowhere else than inside of that payment.
            if from != smart_account
                || to != s.terms.jar
                || amount <= 0
                || amount != s.due
                || s.due_in != Some(permission)
            {
                return Err(Error::OnlyBills);
            }
            s.due = 0;
        } else {
            return Err(Error::OnlyBills);
        }
        save(&env, &key, &s);
        Ok(())
    }

    /// The account takes the allowance away.
    pub fn uninstall(
        env: Env,
        context_rule: ContextRule,
        smart_account: Address,
    ) -> Result<(), Error> {
        smart_account.require_auth();
        let key = Key::Of(smart_account.clone(), context_rule.id);
        load(&env, &key)?;
        env.storage().persistent().remove(&key);
        Ended {
            account: smart_account,
            rule: context_rule.id,
        }
        .publish(&env);
        Ok(())
    }

    /// The terms of an allowance and what went in the current period.
    pub fn get(env: Env, account: Address, rule: u32) -> Option<State> {
        env.storage().persistent().get(&Key::Of(account, rule))
    }

    /// What the key can still spend right now.
    pub fn left(env: Env, account: Address, rule: u32) -> Result<i128, Error> {
        let s = load(&env, &Key::Of(account, rule))?;
        let over = env.ledger().timestamp() >= s.began.saturating_add(s.terms.period);
        Ok(if over {
            s.terms.limit
        } else {
            s.terms.limit - s.spent
        })
    }

    // --- the checker of keys: Ed25519 over the 32 bytes that the account asks to have signed

    pub fn verify(env: Env, hash: Bytes, key_data: BytesN<32>, sig_data: BytesN<64>) -> bool {
        env.crypto().ed25519_verify(&key_data, &hash, &sig_data);
        if let Ok(permission) = BytesN::<32>::try_from(hash) {
            env.storage()
                .temporary()
                .set(&Key::Signed(key_data), &permission);
        }
        true
    }
    pub fn canonicalize_key(_env: Env, key_data: BytesN<32>) -> Bytes {
        key_data.into()
    }
    pub fn batch_canonicalize_key(env: Env, key_data: Vec<BytesN<32>>) -> Vec<Bytes> {
        Vec::from_iter(&env, key_data.iter().map(|k| k.into()))
    }
}

/// One argument of the call that the key wants to make. A call with other arguments is no payment of a bill.
fn arg<T: TryFromVal<Env, Val>>(env: &Env, args: &Vec<Val>, at: u32) -> Result<T, Error> {
    args.get(at)
        .and_then(|v| T::try_from_val(env, &v).ok())
        .ok_or(Error::OnlyBills)
}

/// The permission that the account is asking about: what the key has signed just now, checked by this very contract.
fn signed_now(env: &Env, signers: &Vec<Signer>) -> Result<BytesN<32>, Error> {
    for signer in signers {
        if let Signer::External(checker, key) = signer {
            if checker == env.current_contract_address() {
                let key = BytesN::try_from(key).map_err(|_| Error::NotSigned)?;
                let last = env.storage().temporary().get(&Key::Signed(key));
                return last.ok_or(Error::NotSigned);
            }
        }
    }
    Err(Error::NotSigned)
}

fn load(env: &Env, key: &Key) -> Result<State, Error> {
    env.storage().persistent().get(key).ok_or(Error::NotFound)
}

fn save(env: &Env, key: &Key, state: &State) {
    env.storage().persistent().set(key, state);
    env.storage().persistent().extend_ttl(key, KEEP / 2, KEEP);
    env.deployer()
        .extend_ttl_for_contract_instance(env.current_contract_address(), KEEP / 2, KEEP);
}

#[cfg(test)]
mod test;
