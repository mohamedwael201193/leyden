extern crate std;
use super::*;
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Ledger},
    token::StellarAssetClient,
    vec, IntoVal, Symbol,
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
    env.mock_all_auths();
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
    // What the jar cannot read is no bill of anybody.
    assert!(w
        .us
        .try_enforce(
            &Context::Contract(ContractContext {
                contract: w.jar.address.clone(),
                fn_name: symbol_short!("pay"),
                args: w.pay_args(&w.account, DOLLAR, "lntbs1", 250)
            }),
            &w.signers,
            &w.rule,
            &w.account,
        )
        .is_err());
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
    // Only the account itself can give one or take it away.
    w.env.mock_auths(&[]);
    assert!(w.us.try_install(&t, &w.rule, &w.account).is_err());
}
