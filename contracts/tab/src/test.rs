extern crate std;
use super::*;
use ed25519_dalek::Signer as _;
use ml_dsa::{EncodedSignature, MlDsa65, SigningKey as Quantum};
use soroban_sdk::{
    testutils::{Address as _, Events as _, IssuerFlags, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    xdr::ToXdr,
};
use std::{panic::AssertUnwindSafe, vec::Vec};

const T0: u64 = 1_798_000_000;
const DOLLAR: i128 = 10_000_000;

/// What signs in the tests: the usual kind of key, or a quantum-safe one.
enum Pen {
    Usual(std::boxed::Box<ed25519_dalek::SigningKey>),
    Quantum(std::boxed::Box<Quantum<MlDsa65>>),
}
impl Pen {
    fn usual(n: u8) -> Self {
        Pen::Usual(std::boxed::Box::new(ed25519_dalek::SigningKey::from_bytes(
            &[n; 32],
        )))
    }
    fn quantum(n: u8) -> Self {
        Pen::Quantum(std::boxed::Box::new(Quantum::from_seed(&[n; 32].into())))
    }
    fn public(&self) -> Vec<u8> {
        match self {
            Pen::Usual(k) => k.verifying_key().to_bytes().to_vec(),
            Pen::Quantum(k) => k.expanded_key().verifying_key().encode().to_vec(),
        }
    }
    fn signer(&self, env: &Env) -> Signer {
        let key = self.public();
        match self {
            Pen::Usual(_) => Signer::Ed25519(BytesN::from_array(env, &key.try_into().unwrap())),
            Pen::Quantum(_) => {
                Signer::MlDsa65(env.crypto().sha256(&Bytes::from_slice(env, &key)).into())
            }
        }
    }
    fn sign(&self, text: &[u8]) -> Vec<u8> {
        match self {
            Pen::Usual(k) => k.sign(text).to_bytes().to_vec(),
            Pen::Quantum(k) => {
                let s = k.expanded_key().sign_deterministic(text, &[]).unwrap();
                let bytes: EncodedSignature<MlDsa65> = s.encode();
                bytes.to_vec()
            }
        }
    }
}

struct World {
    env: Env,
    tab: TabContractClient<'static>,
    usdc: TokenClient<'static>,
    issuer: soroban_sdk::testutils::StellarAssetIssuer,
    payer: Address,
    provider: Address,
}
fn world() -> World {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let (payer, provider) = (Address::generate(&env), Address::generate(&env));
    StellarAssetClient::new(&env, &sac.address()).mint(&payer, &(10 * DOLLAR));
    World {
        tab: TabContractClient::new(&env, &env.register(TabContract, (sac.address(),))),
        usdc: TokenClient::new(&env, &sac.address()),
        issuer: sac.issuer(),
        payer,
        provider,
        env,
    }
}
impl World {
    /// Two dollars for a day.
    fn open(&self, pen: &Pen) -> BytesN<32> {
        let signer = pen.signer(&self.env);
        let until = T0 + 86_400;
        self.tab
            .open(&self.payer, &self.provider, &signer, &(2 * DOLLAR), &until);
        id_of(&signer)
    }
    fn secret(&self, n: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[n; 32])
    }
    /// The hash belongs to `secret(7)`.
    fn voucher(&self, pen: &Pen, id: &BytesN<32>, spent: i128, count: u32, more: i128) -> Voucher {
        let hash = self.env.crypto().sha256(&self.secret(7).into()).to_bytes();
        let text = self.tab.words(id, &spent, &count, &more, &hash);
        let signature = pen.sign(&text.iter().collect::<Vec<u8>>());
        Voucher {
            spent,
            count,
            more,
            hash,
            signature: Bytes::from_slice(&self.env, &signature),
            public_key: match pen {
                Pen::Usual(_) => Bytes::new(&self.env),
                Pen::Quantum(_) => Bytes::from_slice(&self.env, &pen.public()),
            },
        }
    }
    fn close(&self, id: &BytesN<32>, v: &Voucher, secret: Option<u8>) -> Result<(), Error> {
        let secret = secret.map(|n| self.secret(n));
        match self.tab.try_close(id, &Some(v.clone()), &secret) {
            Ok(_) => Ok(()),
            Err(e) => Err(e.unwrap()),
        }
    }
    /// Payer, provider, and what is in the contract.
    fn dollars(&self) -> (i128, i128, i128) {
        let of = |a: &Address| self.usdc.balance(a);
        (of(&self.payer), of(&self.provider), of(&self.tab.address))
    }
    /// A wrong signature gives no error of ours, it ends the call.
    fn forged(&self, id: &BytesN<32>, v: &Voucher) {
        let before = self.dollars();
        for secret in [None, Some(self.secret(7))] {
            let end = std::panic::catch_unwind(AssertUnwindSafe(|| {
                self.tab.try_close(id, &Some(v.clone()), &secret)
            }));
            assert!(!matches!(end, Ok(Ok(_)) | Ok(Err(Ok(_)))), "{end:?}");
        }
        assert_eq!(self.dollars(), before);
        assert_eq!(self.tab.get(id).unwrap().state, State::Open);
    }
}

#[test]
fn many_purchases_and_two_transactions_with_both_kinds_of_key() {
    for pen in [Pen::usual(1), Pen::quantum(1)] {
        let w = world();
        let id = w.open(&pen);
        assert_eq!(w.dollars(), (8 * DOLLAR, 0, 2 * DOLLAR));
        // 99 purchases of one cent are behind them, and the shop has just given out the secret for one of three cents.
        let v = w.voucher(&pen, &id, 99 * 100_000, 99, 300_000);
        w.close(&id, &v, Some(7)).unwrap();
        let spent = 102 * 100_000;
        assert_eq!(w.dollars(), (10 * DOLLAR - spent, spent, 0));
        let tab = w.tab.get(&id).unwrap();
        assert_eq!((tab.state, tab.amount), (State::Closed, 0));
        // Closed is closed, for everybody.
        assert_eq!(w.close(&id, &v, Some(7)), Err(Error::Closed));
        assert_eq!(w.tab.try_refund(&id), Err(Ok(Error::Closed)));
        assert_eq!(w.tab.try_hurry(&id), Err(Ok(Error::Closed)));
    }
}

#[test]
fn a_purchase_counts_only_with_the_secret_of_the_shop() {
    for pen in [Pen::usual(2), Pen::quantum(2)] {
        let w = world();
        let id = w.open(&pen);
        // Two purchases were made. For the third the provider has the voucher and has not paid the shop: it guesses.
        let good = w.voucher(&pen, &id, DOLLAR / 2, 2, DOLLAR);
        assert_eq!(w.close(&id, &good, Some(8)), Err(Error::WrongSecret));
        // It makes the past or the purchase larger, or puts a hash there whose secret it knows.
        let mine = w.env.crypto().sha256(&w.secret(8).into()).to_bytes();
        let of = |spent, count, more, hash: &BytesN<32>| Voucher {
            spent,
            count,
            more,
            hash: hash.clone(),
            ..good.clone()
        };
        for v in [
            of(good.spent + 1, 2, good.more, &good.hash),
            of(good.spent, 3, good.more, &good.hash),
            of(good.spent, 2, good.more + 1, &good.hash),
            of(good.spent, 2, good.more, &mine),
        ] {
            w.forged(&id, &v);
        }
        // Without the secret it gets the two that the payer has seen, and nothing for the third.
        w.close(&id, &good, None).unwrap();
        assert_eq!(w.dollars(), (10 * DOLLAR - DOLLAR / 2, DOLLAR / 2, 0));
    }
}

#[test]
fn a_voucher_is_good_for_one_tab_of_one_contract_and_one_key() {
    for (pen, other) in [
        (Pen::usual(3), Pen::usual(4)),
        (Pen::quantum(3), Pen::quantum(4)),
    ] {
        let w = world();
        let (id, second) = (w.open(&pen), w.open(&other));
        let real = w.voucher(&pen, &id, DOLLAR, 1, 0);
        let signed = |text: Vec<u8>| Voucher {
            signature: Bytes::from_slice(&w.env, &pen.sign(&text)),
            ..real.clone()
        };
        let words = |at: &TabContractClient, id: &BytesN<32>| {
            let text = at.words(id, &DOLLAR, &1, &0, &real.hash);
            text.iter().collect::<Vec<u8>>()
        };
        assert_eq!(signed(words(&w.tab, &id)), real);
        // This key signs for the other tab.
        w.forged(&id, &signed(words(&w.tab, &second)));
        // Another contract with the same rules, and another network.
        let there = w.env.register(TabContract, (w.usdc.address.clone(),));
        let there = TabContractClient::new(&w.env, &there);
        w.forged(&id, &signed(words(&there, &id)));
        let mut text = words(&w.tab, &id);
        text[WORDS.len()] ^= 1;
        w.forged(&id, &signed(text));
        // The other key signs for this tab, and brings itself along.
        let theirs = w.voucher(&other, &id, DOLLAR, 1, 0);
        match pen {
            Pen::Usual(_) => w.forged(&id, &theirs),
            Pen::Quantum(_) => {
                assert_eq!(w.close(&id, &theirs, None), Err(Error::WrongKey));
                let mut v = theirs;
                v.public_key = real.public_key.clone();
                w.forged(&id, &v);
                v.public_key = Bytes::new(&w.env);
                assert_eq!(w.close(&id, &v, None), Err(Error::WrongKey));
            }
        }
        // Signatures of the wrong length.
        for cut in [0, 10, real.signature.len() - 1] {
            let mut v = real.clone();
            v.signature = v.signature.slice(0..cut);
            assert_eq!(w.close(&id, &v, None), Err(Error::WrongKey));
        }
        w.close(&id, &real, None).unwrap();
    }
}

#[test]
fn nobody_can_take_more_than_there_is() {
    let w = world();
    let pen = Pen::usual(5);
    let id = w.open(&pen);
    // Another tab lies in the same contract, and its dollars must stay there.
    w.open(&Pen::usual(6));
    for (spent, more) in [
        (2 * DOLLAR + 1, 0),
        (2 * DOLLAR, 1),
        (i128::MAX, 1),
        (0, i128::MAX),
    ] {
        let v = w.voucher(&pen, &id, spent, 1, more);
        assert_eq!(w.close(&id, &v, Some(7)), Err(Error::TooMuch));
    }
    for (spent, more) in [(-1, 0), (DOLLAR, -1), (-1, 2)] {
        let v = w.voucher(&pen, &id, spent, 1, more);
        assert_eq!(w.close(&id, &v, Some(7)), Err(Error::BadAmount));
    }
    // Everything, to the last cent.
    let v = w.voucher(&pen, &id, 2 * DOLLAR - 1, u32::MAX, 1);
    w.close(&id, &v, Some(7)).unwrap();
    assert_eq!(w.dollars(), (6 * DOLLAR, 2 * DOLLAR, 2 * DOLLAR));
}

#[test]
fn an_unused_tab_goes_back_whole_and_its_key_never_opens_another() {
    let w = world();
    let pen = Pen::usual(9);
    let id = w.open(&pen);
    let old = w.voucher(&pen, &id, DOLLAR, 1, 0);
    w.tab.close(&id, &None, &None);
    assert_eq!(w.dollars(), (10 * DOLLAR, 0, 0));
    // Otherwise the old voucher would be worth something again.
    let again = |signer: Signer| {
        w.tab
            .try_open(&w.payer, &w.provider, &signer, &DOLLAR, &(T0 + 86_400))
    };
    assert_eq!(again(pen.signer(&w.env)), Err(Ok(Error::KeyUsed)));
    assert_eq!(again(Signer::MlDsa65(id.clone())), Err(Ok(Error::KeyUsed)));
    assert_eq!(w.close(&id, &old, None), Err(Error::Closed));
}

#[test]
fn the_payer_gets_everything_when_the_provider_never_comes() {
    let w = world();
    let pen = Pen::quantum(10);
    let id = w.open(&pen);
    w.env.ledger().set_timestamp(T0 + 86_399);
    assert_eq!(w.tab.try_refund(&id), Err(Ok(Error::TooEarly)));
    w.env.ledger().set_timestamp(T0 + 86_400);
    w.tab.refund(&id);
    assert_eq!(w.dollars(), (10 * DOLLAR, 0, 0));
    let v = w.voucher(&pen, &id, DOLLAR, 1, 0);
    assert_eq!(w.close(&id, &v, None), Err(Error::Closed));
}

#[test]
fn a_payer_in_a_hurry_waits_one_hour_and_never_longer() {
    let w = world();
    let pen = Pen::usual(11);
    let id = w.open(&pen);
    w.tab.hurry(&id);
    assert_eq!(w.tab.get(&id).unwrap().until, T0 + SHORTEST);
    // Saying it again does not move the hour, so nobody is kept waiting and nobody loses time.
    w.env.ledger().set_timestamp(T0 + 1_800);
    w.tab.hurry(&id);
    assert_eq!(w.tab.get(&id).unwrap().until, T0 + SHORTEST);
    assert_eq!(w.tab.try_refund(&id), Err(Ok(Error::TooEarly)));
    // The provider still comes and gets what it has earned.
    let v = w.voucher(&pen, &id, 0, 0, DOLLAR);
    w.close(&id, &v, Some(7)).unwrap();
    assert_eq!(w.dollars(), (9 * DOLLAR, DOLLAR, 0));

    let second = w.open(&Pen::usual(12));
    w.tab.hurry(&second);
    w.env.ledger().set_timestamp(T0 + 1_800 + SHORTEST);
    w.tab.refund(&second);
    assert_eq!(w.dollars(), (9 * DOLLAR, DOLLAR, 0));
}

#[test]
fn an_account_that_takes_no_dollars_cannot_stop_the_provider() {
    let w = world();
    w.issuer.set_flag(IssuerFlags::RevocableFlag);
    let pen = Pen::usual(13);
    let id = w.open(&pen);
    let line = StellarAssetClient::new(&w.env, &w.usdc.address);
    line.set_authorized(&w.payer, &false);
    let v = w.voucher(&pen, &id, DOLLAR / 2, 5, 0);
    w.close(&id, &v, Some(7)).unwrap();
    let tab = w.tab.get(&id).unwrap();
    assert_eq!((tab.state, tab.amount), (State::Owed, DOLLAR * 3 / 2));
    assert_eq!(w.usdc.balance(&w.provider), DOLLAR / 2);
    // The rest waits, and the provider cannot come a second time for it.
    let v = w.voucher(&pen, &id, DOLLAR, 6, 0);
    assert_eq!(w.close(&id, &v, None), Err(Error::Closed));
    assert_eq!(w.tab.try_hurry(&id), Err(Ok(Error::Closed)));
    assert!(w.tab.try_refund(&id).is_err());
    line.set_authorized(&w.payer, &true);
    w.tab.refund(&id);
    assert_eq!(w.dollars(), (10 * DOLLAR - DOLLAR / 2, DOLLAR / 2, 0));
}

#[test]
fn only_sensible_tabs_are_opened() {
    let w = world();
    let signer = Pen::usual(14).signer(&w.env);
    let open = |amount: i128, until: u64| {
        w.tab
            .try_open(&w.payer, &w.provider, &signer, &amount, &until)
    };
    for amount in [0, -1] {
        assert_eq!(open(amount, T0 + SHORTEST), Err(Ok(Error::BadAmount)));
    }
    for until in [0, T0 + SHORTEST - 1, T0 + LONGEST + 1, u64::MAX] {
        assert_eq!(open(DOLLAR, until), Err(Ok(Error::BadTime)), "{until}");
    }
    assert_eq!(open(DOLLAR, T0 + SHORTEST), Ok(Ok(())));
    let nobody = w.secret(99);
    assert_eq!(w.tab.get(&nobody), None);
    assert_eq!(
        w.tab.try_close(&nobody, &None, &None),
        Err(Ok(Error::NotFound))
    );
    assert_eq!(w.tab.try_refund(&nobody), Err(Ok(Error::NotFound)));
    assert_eq!(w.tab.try_hurry(&nobody), Err(Ok(Error::NotFound)));
    assert_eq!(w.tab.token(), w.usdc.address);
    w.tab.stay();
}

#[test]
fn the_right_person_has_to_sign() {
    let w = world();
    let pen = Pen::usual(15);
    let id = w.open(&pen);
    assert_eq!(w.env.auths()[0].0, w.payer);
    let v = w.voucher(&pen, &id, DOLLAR, 1, 0);
    w.env.set_auths(&[]);
    // Nobody signs.
    assert!(w.tab.try_close(&id, &Some(v.clone()), &None).is_err());
    assert!(w.tab.try_hurry(&id).is_err());
    assert_eq!(w.dollars(), (8 * DOLLAR, 0, 2 * DOLLAR));
    w.env.mock_all_auths();
    w.tab.hurry(&id);
    assert_eq!(w.env.auths()[0].0, w.payer);
    w.close(&id, &v, Some(7)).unwrap();
    assert_eq!(w.env.auths()[0].0, w.provider);
}

#[test]
fn the_ledger_tells_the_whole_story() {
    let w = world();
    let pen = Pen::quantum(16);
    let id = w.open(&pen);
    let v = w.voucher(&pen, &id, 200_000, 2, 100_000);
    w.close(&id, &v, Some(7)).unwrap();
    let settled = Settled {
        provider: w.provider.clone(),
        id,
        payer: w.payer.clone(),
        count: 3,
        spent: 300_000,
        back: 2 * DOLLAR - 300_000,
    };
    let events = w.env.events().all().filter_by_contract(&w.tab.address);
    assert_eq!(
        events.events().last().unwrap(),
        &soroban_sdk::Event::to_xdr(&settled, &w.env, &w.tab.address)
    );
}

/// The bytes that a key signs, written down once more by hand. The library makes the same ones.
#[test]
fn the_words_of_a_voucher() {
    let w = world();
    let mut hand = b"Leyden tab, voucher 1".to_vec();
    hand.extend(w.env.ledger().network_id().to_array());
    let mut name = [0; 56];
    w.tab.address.to_string().copy_into_slice(&mut name);
    hand.extend(name);
    hand.extend([1; 32]);
    hand.extend(5i128.to_be_bytes());
    hand.extend(6u32.to_be_bytes());
    hand.extend(7i128.to_be_bytes());
    hand.extend([2; 32]);
    let text = w.tab.words(&w.secret(1), &5, &6, &7, &w.secret(2));
    assert_eq!(text.iter().collect::<Vec<u8>>(), hand);
}

/// How large a voucher is on the ledger, and what checking it costs. `-- --nocapture` prints it.
#[test]
fn one_signature_for_a_hundred_purchases() {
    for (name, pen) in [("ed25519", Pen::usual(17)), ("ml-dsa-65", Pen::quantum(17))] {
        let w = world();
        let id = w.open(&pen);
        let v = w.voucher(&pen, &id, 99 * 100_000, 99, 100_000);
        let bytes = v.clone().to_xdr(&w.env).len();
        w.env.cost_estimate().budget().reset_default();
        w.close(&id, &v, Some(7)).unwrap();
        let work = w.env.cost_estimate().budget().cpu_instruction_cost();
        std::println!(
            "{name}: {bytes} bytes, {work} instructions, {} bytes a purchase",
            bytes / 100
        );
        assert!(bytes < 6_000 && work < 20_000_000);
    }
}
