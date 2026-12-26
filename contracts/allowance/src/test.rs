extern crate std;
use super::*;
use soroban_sdk::{
    auth::CustomAccountInterface,
    contract, contractimpl,
    crypto::Hash,
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{
        InvokeContractArgs, ScVal, ScVec, SorobanAddressCredentials, SorobanAuthorizationEntry,
        SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials,
    },
    IntoVal, Symbol,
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

/// Stands in for the jar while it waits for an answer: what the policy is asked here, it is asked from inside of it.
#[contract]
struct Till;
#[contractimpl]
impl Till {
    pub fn __constructor(env: Env, token: Address) {
        env.storage().instance().set(&1u32, &token);
    }
    pub fn setup(env: Env) -> Setup {
        let token: Address = env.storage().instance().get(&1u32).unwrap();
        Setup {
            oracle: token.clone(),
            bitcoin: 1,
            token,
        }
    }
    pub fn ask(
        env: Env,
        us: Address,
        context: Context,
        signers: Vec<Signer>,
        rule: ContextRule,
        account: Address,
    ) -> Result<(), Error> {
        match AllowanceClient::new(&env, &us).try_enforce(&context, &signers, &rule, &account) {
            Ok(_) => Ok(()),
            Err(e) => Err(e.unwrap()),
        }
    }
}

/// The part of a smart account that matters here: it asks its policy about every call that was signed for.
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
    type Signature = Val;
    type Error = Error;
    fn __check_auth(
        env: Env,
        _payload: Hash<32>,
        _signature: Val,
        contexts: Vec<Context>,
    ) -> Result<(), Error> {
        let (policy, rule): (Address, ContextRule) = env.storage().instance().get(&1u32).unwrap();
        let us = AllowanceClient::new(&env, &policy);
        for context in contexts {
            us.enforce(
                &context,
                &rule.signers,
                &rule,
                &env.current_contract_address(),
            );
        }
        Ok(())
    }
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
    /// The jar as the policy sees it, and the real one.
    till: TillClient<'static>,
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
    let till = TillClient::new(&env, &env.register(Till, (token.clone(),)));
    StellarAssetClient::new(&env, &token).mint(&account, &(100 * DOLLAR));
    let signers = vec![
        &env,
        Signer::External(us.address.clone(), Bytes::from_array(&env, &[7; 32])),
    ];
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
    World {
        env,
        us,
        till,
        jar,
        token,
        account,
        signers,
        rule,
    }
}

impl World {
    fn terms(&self) -> Terms {
        Terms {
            jar: self.till.address.clone(),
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
    fn ask(&self, contract: &Address, name: &str, args: Vec<Val>) -> Said {
        let context = Context::Contract(ContractContext {
            contract: contract.clone(),
            fn_name: Symbol::new(&self.env, name),
            args,
        });
        match self.till.try_ask(
            &self.us.address,
            &context,
            &self.signers,
            &self.rule,
            &self.account,
        ) {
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
            &self.till.address,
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
        w.send(&w.till.address, 2 * DOLLAR).unwrap();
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
    assert_eq!(w.send(&w.till.address, 1), Err(Error::OnlyBills));
    w.pay(DOLLAR, &bill(9, 1, 2_000_000)).unwrap();
    // Not to somebody else, not another amount, and not twice.
    assert_eq!(w.send(&thief, DOLLAR), Err(Error::OnlyBills));
    assert_eq!(w.send(&w.till.address, DOLLAR + 1), Err(Error::OnlyBills));
    w.send(&w.till.address, DOLLAR).unwrap();
    assert_eq!(w.send(&w.till.address, DOLLAR), Err(Error::OnlyBills));
    // No other call of the jar or the dollar, no other contract, and no new contracts.
    let args = || w.pay_args(&w.account, DOLLAR, &bill(9, 2, 2_000_000), 250);
    for (contract, name) in [
        (&w.till.address, "hold"),
        (&w.till.address, "open"),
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
            &w.till.address,
            "pay",
            w.pay_args(&thief, DOLLAR, &bill(9, 2, 2_000_000), 250)
        ),
        Err(Error::OnlyBills)
    );
    assert_eq!(
        w.ask(&w.till.address, "pay", vec![&w.env]),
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
            &w.till.address,
            "pay",
            w.pay_args(&w.account, DOLLAR, &bill(9, 1, 2_000_000), over),
        )
    };
    assert_eq!(ask(0), Err(Error::PriceNotChecked));
    assert_eq!(ask(251), Err(Error::PriceNotChecked));
    ask(1).unwrap();
    let nobody: Vec<Signer> = vec![&w.env];
    let context = Context::Contract(ContractContext {
        contract: w.till.address.clone(),
        fn_name: symbol_short!("pay"),
        args: w.pay_args(&w.account, 1, &bill(9, 1, 2_000_000), 1),
    });
    assert_eq!(
        w.till
            .try_ask(&w.us.address, &context, &nobody, &w.rule, &w.account),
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
    // Only the account itself can give one or take it away.
    w.env.mock_auths(&[]);
    assert!(w.us.try_install(&t, &w.rule, &w.account).is_err());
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
        let entries: std::vec::Vec<SorobanAuthorizationEntry> = roots
            .into_iter()
            .map(|root_invocation| {
                self.nonce.set(self.nonce.get() + 1);
                SorobanAuthorizationEntry {
                    credentials: SorobanCredentials::Address(SorobanAddressCredentials {
                        address: (&self.account).into(),
                        nonce: self.nonce.get(),
                        signature_expiration_ledger: 1_000,
                        signature: ScVal::Void,
                    }),
                    root_invocation,
                }
            })
            .collect();
        self.w.env.set_auths(&entries);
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
    // It has used up its own limit with that.
    assert_eq!(l.w.us.left(&l.account, &1), 0);
}

#[test]
fn it_answers_only_while_the_jar_is_paying() {
    let w = world();
    w.install(&w.terms());
    let context = Context::Contract(ContractContext {
        contract: w.till.address.clone(),
        fn_name: symbol_short!("pay"),
        args: w.pay_args(&w.account, DOLLAR, &bill(9, 1, 2_000_000), 250),
    });
    assert_eq!(
        w.us.try_enforce(&context, &w.signers, &w.rule, &w.account),
        Err(Ok(Error::NotPaying))
    );
    w.pay(DOLLAR, &bill(9, 1, 2_000_000)).unwrap();
}
