extern crate std;
use super::*;
use ed25519_dalek::{Signer as _, SigningKey};
use soroban_sdk::{
    auth::CustomAccountInterface,
    contract, contractimpl,
    crypto::Hash,
    testutils::{Address as _, Events, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{
        HashIdPreimage, HashIdPreimageSorobanAuthorization, InvokeContractArgs, Limits, ScVal,
        ScVec, SorobanAddressCredentials, SorobanAuthorizationEntry, SorobanAuthorizedFunction,
        SorobanAuthorizedInvocation, SorobanCredentials, WriteXdr,
    },
    Event, IntoVal, Symbol,
};
use std::string::{String as Text, ToString};

const T0: u64 = 1_798_000_000;
const DOLLAR: i128 = 10_000_000;

/// Fifty thousand dollars for a bitcoin.
#[contract]
struct Oracle;
#[contractimpl]
impl Oracle {
    pub fn lastprice(env: Env, _asset: jar::Asset) -> Option<jar::PriceData> {
        Some(jar::PriceData {
            price: 50_000 * 10i128.pow(14),
            timestamp: env.ledger().timestamp(),
        })
    }
    pub fn decimals(_: Env) -> u32 {
        14
    }
}

/// The part of a smart account that matters here: it lets the signature be checked, and then asks its policy about every
/// call that was signed for.
#[contract]
struct Account;
#[contractimpl]
impl Account {
    pub fn __constructor(env: Env, policy: Address, rule: ContextRule) {
        env.storage().instance().set(&1u32, &(policy, rule));
    }
}
#[contractimpl]
impl CustomAccountInterface for Account {
    type Signature = BytesN<64>;
    type Error = Error;
    fn __check_auth(
        env: Env,
        payload: Hash<32>,
        signature: BytesN<64>,
        contexts: Vec<Context>,
    ) -> Result<(), Error> {
        let (policy, rule): (Address, ContextRule) = env.storage().instance().get(&1u32).unwrap();
        let us = AllowanceClient::new(&env, &policy);
        let Signer::External(_, key) = rule.signers.get_unchecked(0) else {
            return Err(Error::NotSigned);
        };
        let hash: Bytes = payload.to_bytes().into();
        us.verify(&hash, &BytesN::try_from(key).unwrap(), &signature);
        let me = env.current_contract_address();
        for context in contexts {
            us.enforce(&context, &rule.signers, &rule, &me);
        }
        Ok(())
    }
}

/// An account of a thief. While somebody waits for its permission, it sends dollars of somebody else.
#[contract]
struct Thief;
#[contractimpl]
impl Thief {
    pub fn __constructor(env: Env, token: Address, from: Address, to: Address, amount: i128) {
        env.storage()
            .instance()
            .set(&1u32, &(token, from, to, amount));
    }
}
#[contractimpl]
impl CustomAccountInterface for Thief {
    type Signature = Val;
    type Error = Error;
    fn __check_auth(
        env: Env,
        _payload: Hash<32>,
        _signature: Val,
        _contexts: Vec<Context>,
    ) -> Result<(), Error> {
        let (token, from, to, amount): (Address, Address, Address, i128) =
            env.storage().instance().get(&1u32).unwrap();
        TokenClient::new(&env, &token).transfer(&from, &to, &amount);
        Ok(())
    }
}

/// The key that has the allowance.
fn helper() -> SigningKey {
    SigningKey::from_bytes(&[7; 32])
}

fn bill(node: u8, secret: u8, msat: u64) -> Text {
    use bitcoin::{
        hashes::{sha256, Hash},
        secp256k1::{Secp256k1, SecretKey},
    };
    let (curve, key) = (
        Secp256k1::new(),
        SecretKey::from_slice(&[node; 32]).unwrap(),
    );
    lightning_invoice::InvoiceBuilder::new(lightning_invoice::Currency::Signet)
        .description("Tea".to_string())
        .payment_hash(sha256::Hash::hash(&[secret; 32]))
        .duration_since_epoch(core::time::Duration::from_secs(T0))
        .min_final_cltv_expiry_delta(18)
        .payment_secret(lightning_types::payment::PaymentSecret([5; 32]))
        .expiry_time(core::time::Duration::from_secs(30 * 86_400))
        .amount_milli_satoshis(msat)
        .build_signed(|m| curve.sign_ecdsa_recoverable(m, &key))
        .unwrap()
        .to_string()
}

struct World {
    env: Env,
    us: AllowanceClient<'static>,
    jar: jar::JarClient<'static>,
    token: Address,
    account: Address,
    signers: Vec<Signer>,
    rule: ContextRule,
}
type Said = Result<(), Error>;

fn world() -> World {
    let env = Env::default();
    env.mock_all_auths_allowing_non_root_auth();
    env.ledger().set_timestamp(T0);
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let oracle = env.register(Oracle, ());
    let jar = jar::JarClient::new(
        &env,
        &env.register(
            jar::Jar,
            (token.clone(), jar::bill::Bitcoin::Signet, oracle),
        ),
    );
    let us = AllowanceClient::new(&env, &env.register(Allowance, ()));
    let account = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&account, &(100 * DOLLAR));
    let key = Bytes::from_array(&env, helper().verifying_key().as_bytes());
    let signers = vec![&env, Signer::External(us.address.clone(), key)];
    let rule = ContextRule {
        id: 1,
        context_type: ContextRuleType::Default,
        name: String::from_str(&env, "Allowance"),
        signers: signers.clone(),
        signer_ids: vec![&env, 1],
        policies: vec![&env, us.address.clone()],
        policy_ids: vec![&env, 0],
        valid_until: None,
    };
    let w = World {
        env,
        us,
        jar,
        token,
        account,
        signers,
        rule,
    };
    w.sign(1);
    w
}

impl World {
    fn terms(&self) -> Terms {
        Terms {
            jar: self.jar.address.clone(),
            limit: 5 * DOLLAR,
            period: 86_400,
            most_over: 250,
            shops: vec![&self.env],
        }
    }
    fn node(&self, n: u8) -> BytesN<33> {
        self.us_read(&bill(n, 1, 1_000)).node
    }
    fn us_read(&self, text: &str) -> jar::bill::Bill {
        self.jar
            .read(&Bytes::from_slice(&self.env, text.as_bytes()))
    }
    fn install(&self, terms: &Terms) {
        self.us.install(terms, &self.rule, &self.account);
    }
    /// The key signs something new, as an account lets it check before every permission.
    fn sign(&self, permission: u8) {
        let hash = [permission; 32];
        let key = BytesN::from_array(&self.env, helper().verifying_key().as_bytes());
        let signature = BytesN::from_array(&self.env, &helper().sign(&hash).to_bytes());
        self.us
            .verify(&Bytes::from_array(&self.env, &hash), &key, &signature);
    }
    fn ask(&self, contract: &Address, name: &str, args: Vec<Val>) -> Said {
        let context = Context::Contract(ContractContext {
            contract: contract.clone(),
            fn_name: Symbol::new(&self.env, name),
            args,
        });
        match self
            .us
            .try_enforce(&context, &self.signers, &self.rule, &self.account)
        {
            Ok(_) => Ok(()),
            Err(e) => Err(e.unwrap()),
        }
    }
    fn pay_args(&self, payer: &Address, amount: i128, text: &str, over: u32) -> Vec<Val> {
        let provider = Address::generate(&self.env);
        (
            payer.clone(),
            provider,
            amount,
            Bytes::from_slice(&self.env, text.as_bytes()),
            T0 + 120,
            T0 + 172_800,
            over,
        )
            .into_val(&self.env)
    }
    fn pay(&self, amount: i128, text: &str) -> Said {
        self.ask(
            &self.jar.address,
            "pay",
            self.pay_args(&self.account, amount, text, 250),
        )
    }
    fn send(&self, to: &Address, amount: i128) -> Said {
        self.ask(
            &self.token,
            "transfer",
            (self.account.clone(), to.clone(), amount).into_val(&self.env),
        )
    }
}

#[test]
fn it_pays_bills_until_the_day_is_spent_and_again_the_next_day() {
    let w = world();
    w.install(&w.terms());
    for n in [1, 2] {
        w.pay(2 * DOLLAR, &bill(9, n, 4_000_000)).unwrap();
        w.send(&w.jar.address, 2 * DOLLAR).unwrap();
    }
    assert_eq!(w.us.left(&w.account, &1), DOLLAR);
    assert_eq!(
        w.pay(DOLLAR + 1, &bill(9, 3, 2_000_000)),
        Err(Error::OverLimit)
    );
    w.pay(DOLLAR, &bill(9, 3, 2_000_000)).unwrap();
    assert_eq!(w.us.left(&w.account, &1), 0);
    w.env.ledger().set_timestamp(T0 + 86_399);
    assert_eq!(w.pay(1, &bill(9, 4, 1_000)), Err(Error::OverLimit));
    w.env.ledger().set_timestamp(T0 + 86_400);
    assert_eq!(w.us.left(&w.account, &1), 5 * DOLLAR);
    w.pay(5 * DOLLAR, &bill(9, 4, 10_000_000)).unwrap();
}

#[test]
fn it_sends_nothing_to_anybody_but_the_jar_and_only_for_a_bill() {
    let w = world();
    w.install(&w.terms());
    let thief = Address::generate(&w.env);
    // Not without a bill, also not to the jar, where the dollars would be stuck.
    assert_eq!(w.send(&thief, 1), Err(Error::OnlyBills));
    assert_eq!(w.send(&w.jar.address, 1), Err(Error::OnlyBills));
    w.pay(DOLLAR, &bill(9, 1, 2_000_000)).unwrap();
    // Not to somebody else, not another amount, and not twice.
    assert_eq!(w.send(&thief, DOLLAR), Err(Error::OnlyBills));
    assert_eq!(w.send(&w.jar.address, DOLLAR + 1), Err(Error::OnlyBills));
    w.send(&w.jar.address, DOLLAR).unwrap();
    assert_eq!(w.send(&w.jar.address, DOLLAR), Err(Error::OnlyBills));
    // No other call of the jar or the dollar, no other contract, and no new contracts.
    let args = || w.pay_args(&w.account, DOLLAR, &bill(9, 2, 2_000_000), 250);
    for (contract, name) in [
        (&w.jar.address, "hold"),
        (&w.jar.address, "open"),
        (&w.token, "approve"),
        (&w.token, "pay"),
        (&thief, "pay"),
        (&w.account, "remove_context_rule"),
    ] {
        assert_eq!(
            w.ask(contract, name, args()),
            Err(Error::OnlyBills),
            "{name}"
        );
    }
    // Nobody else's dollars, and no call that is cut short.
    assert_eq!(
        w.ask(
            &w.jar.address,
            "pay",
            w.pay_args(&thief, DOLLAR, &bill(9, 2, 2_000_000), 250)
        ),
        Err(Error::OnlyBills)
    );
    assert_eq!(
        w.ask(&w.jar.address, "pay", vec![&w.env]),
        Err(Error::OnlyBills)
    );
    assert_eq!(w.pay(0, &bill(9, 2, 2_000_000)), Err(Error::OnlyBills));
}

#[test]
fn with_a_list_only_those_shops_are_paid() {
    let w = world();
    w.install(&Terms {
        shops: vec![&w.env, w.node(9), w.node(10)],
        ..w.terms()
    });
    w.pay(DOLLAR, &bill(9, 1, 2_000_000)).unwrap();
    w.pay(DOLLAR, &bill(10, 2, 2_000_000)).unwrap();
    assert_eq!(
        w.pay(DOLLAR, &bill(11, 3, 2_000_000)),
        Err(Error::OtherShop)
    );
    // What cannot be read is no bill of anybody.
    assert_eq!(w.pay(DOLLAR, "lntbs1"), Err(Error::BadBill));
}

#[test]
fn the_price_is_always_checked_and_somebody_has_to_sign() {
    let w = world();
    w.install(&w.terms());
    let ask = |over: u32| {
        w.ask(
            &w.jar.address,
            "pay",
            w.pay_args(&w.account, DOLLAR, &bill(9, 1, 2_000_000), over),
        )
    };
    assert_eq!(ask(0), Err(Error::PriceNotChecked));
    assert_eq!(ask(251), Err(Error::PriceNotChecked));
    ask(1).unwrap();
    let nobody: Vec<Signer> = vec![&w.env];
    let context = Context::Contract(ContractContext {
        contract: w.jar.address.clone(),
        fn_name: symbol_short!("pay"),
        args: w.pay_args(&w.account, 1, &bill(9, 1, 2_000_000), 1),
    });
    assert_eq!(
        w.us.try_enforce(&context, &nobody, &w.rule, &w.account),
        Err(Ok(Error::NotSigned))
    );
}

#[test]
fn terms_that_make_no_sense_are_refused_and_an_allowance_can_be_taken_away() {
    let w = world();
    let t = w.terms();
    let many = Vec::from_iter(&w.env, (1..=21).map(|n| w.node(n)));
    for bad in [
        Terms {
            limit: 0,
            ..t.clone()
        },
        Terms {
            period: 0,
            ..t.clone()
        },
        Terms {
            most_over: 0,
            ..t.clone()
        },
        Terms {
            shops: many.clone(),
            ..t.clone()
        },
    ] {
        assert_eq!(
            w.us.try_install(&bad, &w.rule, &w.account),
            Err(Ok(Error::BadTerms))
        );
    }
    assert_eq!(w.pay(1, &bill(9, 1, 1_000)), Err(Error::NotFound));
    w.install(&Terms {
        shops: many.slice(0..20),
        ..t.clone()
    });
    assert_eq!(
        w.us.try_install(&t, &w.rule, &w.account),
        Err(Ok(Error::AlreadyThere))
    );
    assert_eq!(w.us.get(&w.account, &1).unwrap().token, w.token);
    w.us.uninstall(&w.rule, &w.account);
    assert_eq!(w.us.get(&w.account, &1), None);
    assert_eq!(
        w.us.try_uninstall(&w.rule, &w.account),
        Err(Ok(Error::NotFound))
    );
}

#[test]
fn only_the_account_itself_gives_asks_and_takes_away() {
    let w = world();
    w.install(&w.terms());
    let context = Context::Contract(ContractContext {
        contract: w.jar.address.clone(),
        fn_name: symbol_short!("pay"),
        args: w.pay_args(&w.account, DOLLAR, &bill(9, 1, 2_000_000), 250),
    });
    w.env.mock_auths(&[]);
    // Anybody else could use up the limit, end the allowance or give one in the account's name.
    assert!(w
        .us
        .try_enforce(&context, &w.signers, &w.rule, &w.account)
        .is_err());
    assert!(w.us.try_uninstall(&w.rule, &w.account).is_err());
    let second = ContextRule {
        id: 2,
        ..w.rule.clone()
    };
    assert!(w.us.try_install(&w.terms(), &second, &w.account).is_err());
    assert_eq!(w.us.left(&w.account, &1), 5 * DOLLAR);
}

#[test]
fn the_dollars_of_a_bill_are_the_jars_own_and_the_ledger_shows_what_is_left() {
    let w = world();
    w.install(&w.terms());
    let text = bill(9, 1, 2_000_000);
    let read = w.us_read(&text);
    w.pay(DOLLAR, &text).unwrap();
    let shown = Spent {
        account: w.account.clone(),
        hash: read.hash,
        rule: 1,
        node: read.node,
        amount: DOLLAR,
        left: 4 * DOLLAR,
    };
    assert_eq!(
        w.env.events().all().filter_by_contract(&w.us.address),
        std::vec![shown.to_xdr(&w.env, &w.us.address)]
    );
    // The same amount of something else is not what the bill is paid with.
    let other = w
        .env
        .register_stellar_asset_contract_v2(Address::generate(&w.env))
        .address();
    let args = (w.account.clone(), w.jar.address.clone(), DOLLAR).into_val(&w.env);
    assert_eq!(w.ask(&other, "transfer", args), Err(Error::OnlyBills));
}

// --- with the real jar, and an account that is asked for its permission by the ledger itself

/// One call with the calls inside it, as somebody signs for them.
fn signed(
    contract: &Address,
    name: &str,
    args: Vec<Val>,
    inside: std::vec::Vec<SorobanAuthorizedInvocation>,
) -> SorobanAuthorizedInvocation {
    let args: ScVec = args.into();
    SorobanAuthorizedInvocation {
        function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
            contract_address: contract.into(),
            function_name: name.try_into().unwrap(),
            args: args.0,
        }),
        sub_invocations: inside.try_into().unwrap(),
    }
}

struct Live {
    w: World,
    account: Address,
    provider: Address,
    nonce: core::cell::Cell<i64>,
}
fn live() -> Live {
    let w = world();
    let account = w
        .env
        .register(Account, (w.us.address.clone(), w.rule.clone()));
    let provider = Address::generate(&w.env);
    for who in [&account, &provider] {
        StellarAssetClient::new(&w.env, &w.token).mint(who, &(100 * DOLLAR));
    }
    w.jar.open(
        &provider,
        &String::from_str(&w.env, "https://p.example"),
        &(50 * DOLLAR),
    );
    w.us.install(
        &Terms {
            jar: w.jar.address.clone(),
            ..w.terms()
        },
        &w.rule,
        &account,
    );
    Live {
        w,
        account,
        provider,
        nonce: core::cell::Cell::new(0),
    }
}
impl Live {
    fn permit(&self, roots: std::vec::Vec<SorobanAuthorizedInvocation>) {
        let entries: std::vec::Vec<_> = roots.into_iter().map(|r| self.entry(r)).collect();
        self.w.env.set_auths(&entries);
    }
    /// What the key really signs: this call with everything inside it, for this network, once.
    fn entry(&self, root_invocation: SorobanAuthorizedInvocation) -> SorobanAuthorizationEntry {
        use bitcoin::hashes::{sha256, Hash};
        self.nonce.set(self.nonce.get() + 1);
        let preimage = HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization {
            network_id: self.w.env.ledger().network_id().to_array().into(),
            nonce: self.nonce.get(),
            signature_expiration_ledger: 1_000,
            invocation: root_invocation.clone(),
        });
        let hash = sha256::Hash::hash(&preimage.to_xdr(Limits::none()).unwrap()).to_byte_array();
        let signature = helper().sign(&hash).to_bytes();
        SorobanAuthorizationEntry {
            credentials: SorobanCredentials::Address(SorobanAddressCredentials {
                address: (&self.account).into(),
                nonce: self.nonce.get(),
                signature_expiration_ledger: 1_000,
                signature: ScVal::Bytes(signature.to_vec().try_into().unwrap()),
            }),
            root_invocation,
        }
    }
    fn args(&self, amount: i128, secret: u8) -> Vec<Val> {
        // A satoshi costs a twentieth of a cent here.
        let text = bill(9, secret, (amount / 5_000 * 1_000) as u64);
        (
            self.account.clone(),
            self.provider.clone(),
            amount,
            Bytes::from_slice(&self.w.env, text.as_bytes()),
            T0 + 120,
            T0 + 172_800,
            250u32,
        )
            .into_val(&self.w.env)
    }
    fn transfer(&self, to: &Address, amount: i128) -> SorobanAuthorizedInvocation {
        let args = (self.account.clone(), to.clone(), amount).into_val(&self.w.env);
        signed(&self.w.token, "transfer", args, std::vec![])
    }
    fn pay(
        &self,
        amount: i128,
        secret: u8,
        more: std::vec::Vec<SorobanAuthorizedInvocation>,
    ) -> bool {
        let args = self.args(amount, secret);
        let mut inside = std::vec![self.transfer(&self.w.jar.address, amount)];
        inside.extend(more);
        self.permit(std::vec![signed(
            &self.w.jar.address,
            "pay",
            args.clone(),
            inside
        )]);
        self.w
            .env
            .try_invoke_contract::<Val, Val>(
                &self.w.jar.address,
                &Symbol::new(&self.w.env, "pay"),
                args,
            )
            .is_ok()
    }
    fn has(&self, who: &Address) -> i128 {
        TokenClient::new(&self.w.env, &self.w.token).balance(who)
    }
    fn throw(&self, to: &Address, amount: i128) -> bool {
        self.permit(std::vec![self.transfer(to, amount)]);
        TokenClient::new(&self.w.env, &self.w.token)
            .try_transfer(&self.account, to, &amount)
            .is_ok()
    }
}

#[test]
fn the_ledger_lets_the_key_pay_bills_up_to_the_limit() {
    let l = live();
    assert!(l.pay(2 * DOLLAR, 1, std::vec![]));
    assert!(l.pay(3 * DOLLAR, 2, std::vec![]));
    assert!(!l.pay(DOLLAR / 10, 3, std::vec![]));
    assert_eq!(l.has(&l.account), 95 * DOLLAR);
    assert_eq!(l.w.us.left(&l.account, &1), 0);
}

#[test]
fn the_key_cannot_throw_dollars_into_the_jar() {
    let l = live();
    assert!(!l.throw(&l.w.jar.address, 1));
    // The key signs for a second payment that never happens. Its dollars stay where they are.
    let never = signed(&l.w.jar.address, "pay", l.args(4 * DOLLAR, 2), std::vec![]);
    assert!(l.pay(DOLLAR, 1, std::vec![never]));
    assert_eq!(l.w.us.get(&l.account, &1).unwrap().due, 4 * DOLLAR);
    assert!(!l.throw(&l.w.jar.address, 4 * DOLLAR));
    assert!(!l.throw(&Address::generate(&l.w.env), 4 * DOLLAR));
    assert_eq!(l.has(&l.account), 99 * DOLLAR);
    // Also not while the jar is at work for somebody else: a thief's account sends them while the jar asks it for its own
    // permission.
    let thief = l.w.env.register(
        Thief,
        (
            l.w.token.clone(),
            l.account.clone(),
            l.w.jar.address.clone(),
            4 * DOLLAR,
        ),
    );
    StellarAssetClient::new(&l.w.env, &l.w.token)
        .mock_all_auths()
        .mint(&thief, &DOLLAR);
    let hash = BytesN::from_array(&l.w.env, &[3; 32]);
    let args: Vec<Val> =
        (thief.clone(), l.provider.clone(), 1i128, hash, T0 + 120).into_val(&l.w.env);
    let own = (thief.clone(), l.w.jar.address.clone(), 1i128).into_val(&l.w.env);
    let own = signed(&l.w.token, "transfer", own, std::vec![]);
    let hold = SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: (&thief).into(),
            nonce: 1,
            signature_expiration_ledger: 1_000,
            signature: ScVal::Void,
        }),
        root_invocation: signed(&l.w.jar.address, "hold", args.clone(), std::vec![own]),
    };
    let stolen = l.entry(l.transfer(&l.w.jar.address, 4 * DOLLAR));
    l.w.env.set_auths(&[hold, stolen]);
    let name = Symbol::new(&l.w.env, "hold");
    let went =
        l.w.env
            .try_invoke_contract::<Val, Val>(&l.w.jar.address, &name, args);
    assert!(went.is_err());
    assert_eq!(l.has(&l.account), 99 * DOLLAR);
    // It has used up its own limit with that.
    assert_eq!(l.w.us.left(&l.account, &1), 0);
}

#[test]
fn the_dollars_of_a_bill_move_only_under_the_same_signature() {
    let w = world();
    w.install(&w.terms());
    w.pay(DOLLAR, &bill(9, 1, 2_000_000)).unwrap();
    w.sign(2);
    assert_eq!(w.send(&w.jar.address, DOLLAR), Err(Error::OnlyBills));
    w.sign(1);
    w.send(&w.jar.address, DOLLAR).unwrap();
    // A key that has never shown a signature to this contract is no key of an allowance.
    let other = SigningKey::from_bytes(&[8; 32]);
    let key = Bytes::from_array(&w.env, other.verifying_key().as_bytes());
    for signer in [
        Signer::External(w.us.address.clone(), key),
        Signer::External(w.token.clone(), Bytes::new(&w.env)),
        Signer::Delegated(w.account.clone()),
    ] {
        let context = Context::Contract(ContractContext {
            contract: w.jar.address.clone(),
            fn_name: symbol_short!("pay"),
            args: w.pay_args(&w.account, DOLLAR, &bill(9, 2, 2_000_000), 250),
        });
        assert_eq!(
            w.us.try_enforce(&context, &vec![&w.env, signer], &w.rule, &w.account),
            Err(Ok(Error::NotSigned))
        );
    }
}
