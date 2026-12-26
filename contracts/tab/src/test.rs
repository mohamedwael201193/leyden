extern crate std;
use super::*;
use ed25519_dalek::{Signer as _, SigningKey};
use soroban_sdk::{
    testutils::{Address as _, Events as _, IssuerFlags, Ledger as _, StellarAssetIssuer},
    token::{StellarAssetClient, TokenClient},
};
use std::{panic::AssertUnwindSafe, vec::Vec};

const T0: u64 = 1_798_000_000;
const DOLLAR: i128 = 10_000_000;
/// The shop's secret in every voucher here is `[7; 32]`.
const SHOP: u8 = 7;

struct World {
    env: Env,
    tab: TabContractClient<'static>,
    usdc: TokenClient<'static>,
    issuer: StellarAssetIssuer,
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
fn pen(n: u8) -> SigningKey {
    SigningKey::from_bytes(&[n; 32])
}
impl World {
    /// Two dollars for a day.
    fn open(&self, pen: &SigningKey) -> BytesN<32> {
        let id = BytesN::from_array(&self.env, &pen.verifying_key().to_bytes());
        let until = T0 + 86_400;
        self.tab
            .open(&self.payer, &self.provider, &id, &(2 * DOLLAR), &until);
        id
    }
    fn secret(&self, n: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[n; 32])
    }
    fn hash(&self, n: u8) -> BytesN<32> {
        self.env.crypto().sha256(self.secret(n).as_ref()).to_bytes()
    }
    fn sign(&self, pen: &SigningKey, text: &Bytes) -> BytesN<64> {
        let text = text.iter().collect::<Vec<u8>>();
        BytesN::from_array(&self.env, &pen.sign(&text).to_bytes())
    }
    fn voucher(
        &self,
        pen: &SigningKey,
        id: &BytesN<32>,
        spent: i128,
        count: u32,
        more: i128,
    ) -> Voucher {
        let hash = self.hash(SHOP);
        let text = self.tab.words(id, &spent, &count, &more, &hash);
        Voucher {
            spent,
            count,
            more,
            hash,
            signature: self.sign(pen, &text),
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
        for secret in [None, Some(self.secret(SHOP))] {
            let end = std::panic::catch_unwind(AssertUnwindSafe(|| {
                self.tab.try_close(id, &Some(v.clone()), &secret)
            }));
            assert!(!matches!(end, Ok(Ok(_)) | Ok(Err(Ok(_)))), "{end:?}");
        }
        assert_eq!(self.dollars(), before);
        assert!(self.tab.get(id).unwrap().open);
    }
    /// The last event of the contract is this one.
    fn said(&self, event: impl soroban_sdk::Event) {
        let events = self.env.events().all();
        let ours = events.filter_by_contract(&self.tab.address);
        let last = ours.events().last().cloned();
        assert_eq!(last, Some(event.to_xdr(&self.env, &self.tab.address)));
    }
    fn later(&self, seconds: u64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + seconds);
    }
}

#[test]
fn many_purchases_and_two_transactions() {
    let (w, pen) = (world(), pen(1));
    let id = w.open(&pen);
    assert_eq!(w.dollars(), (8 * DOLLAR, 0, 2 * DOLLAR));
    // 99 purchases of one cent are behind them, and the shop has just given out the secret for one of three cents.
    let v = w.voucher(&pen, &id, 99 * 100_000, 99, 300_000);
    w.close(&id, &v, Some(SHOP)).unwrap();
    w.said(Settled {
        provider: w.provider.clone(),
        id: id.clone(),
        payer: w.payer.clone(),
        count: 100,
        spent: 102 * 100_000,
        back: 2 * DOLLAR - 102 * 100_000,
        owed: 0,
        held: 0,
        secret: Some(w.secret(SHOP)),
    });
    let spent = 102 * 100_000;
    assert_eq!(w.dollars(), (10 * DOLLAR - spent, spent, 0));
    // Closed is closed, for everybody.
    assert_eq!(w.close(&id, &v, Some(SHOP)), Err(Error::Closed));
    let secret = w.secret(SHOP);
    for late in [0, HELD] {
        w.later(late);
        assert_eq!(w.tab.try_refund(&id), Err(Ok(Error::Closed)));
        assert_eq!(w.tab.try_hurry(&id), Err(Ok(Error::Closed)));
        assert_eq!(w.tab.try_claim(&id, &secret), Err(Ok(Error::Closed)));
        assert_eq!(w.tab.try_give_back(&id), Err(Ok(Error::Closed)));
    }
}

#[test]
fn a_purchase_counts_only_with_the_secret_of_the_shop() {
    let (w, pen) = (world(), pen(2));
    let id = w.open(&pen);
    // Two purchases were made. For the third the provider has the voucher and has not paid the shop: it guesses.
    let good = w.voucher(&pen, &id, DOLLAR / 2, 2, DOLLAR);
    assert_eq!(w.close(&id, &good, Some(8)), Err(Error::WrongSecret));
    // It makes the past or the purchase larger, or puts a hash there whose secret it knows.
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
        of(good.spent, 2, good.more, &w.hash(8)),
    ] {
        w.forged(&id, &v);
    }
    // Without the secret it gets the two that the payer has seen. The third waits, and a guess does not open it.
    w.close(&id, &good, None).unwrap();
    let half = DOLLAR / 2;
    assert_eq!(w.dollars(), (8 * DOLLAR + half, half, DOLLAR));
    assert_eq!(
        w.tab.try_claim(&id, &w.secret(8)),
        Err(Ok(Error::WrongSecret))
    );
    // The shop did not take the payment, and the provider says so.
    w.tab.give_back(&id);
    assert_eq!(w.env.auths()[0].0, w.provider);
    assert_eq!(w.dollars(), (10 * DOLLAR - half, half, 0));
}

/// The payer is the shop too. It holds the Lightning payment back, takes the dollars after an hour and then the bitcoin.
#[test]
fn a_shop_that_holds_the_payment_back_gains_nothing() {
    let (w, pen) = (world(), pen(3));
    let id = w.open(&pen);
    let v = w.voucher(&pen, &id, 0, 0, DOLLAR);
    w.tab.hurry(&id);
    w.later(SHORTEST - 1);
    // The provider closes in time and has no secret yet.
    w.close(&id, &v, None).unwrap();
    assert_eq!(w.dollars(), (9 * DOLLAR, 0, DOLLAR));
    w.later(HELD - 1);
    assert_eq!(w.tab.try_refund(&id), Err(Ok(Error::TooEarly)));
    // Now the shop takes the bitcoin, and so its secret is out. Anybody can bring it, and only the provider is paid.
    w.env.set_auths(&[]);
    w.tab.claim(&id, &w.secret(SHOP));
    assert_eq!(w.dollars(), (9 * DOLLAR, DOLLAR, 0));
    assert_eq!(
        w.tab.try_claim(&id, &w.secret(SHOP)),
        Err(Ok(Error::Closed))
    );
}

#[test]
fn a_payment_that_never_ends_comes_back_after_two_days() {
    let (w, pen) = (world(), pen(4));
    let id = w.open(&pen);
    w.close(&id, &w.voucher(&pen, &id, DOLLAR, 1, DOLLAR), None)
        .unwrap();
    w.later(HELD);
    w.tab.refund(&id);
    assert_eq!(w.dollars(), (9 * DOLLAR, DOLLAR, 0));
    // The secret is worth nothing now. A provider has these two days, and Lightning needs less.
    let secret = w.secret(SHOP);
    assert_eq!(w.tab.try_claim(&id, &secret), Err(Ok(Error::Closed)));
}

#[test]
fn a_voucher_is_good_for_one_tab_of_one_contract_and_one_key() {
    let (w, pen, other) = (world(), pen(5), pen(6));
    let (id, second) = (w.open(&pen), w.open(&other));
    let real = w.voucher(&pen, &id, DOLLAR, 1, 0);
    let signed = |text: Bytes| Voucher {
        signature: w.sign(&pen, &text),
        ..real.clone()
    };
    let words = |at: &TabContractClient, id| at.words(id, &DOLLAR, &1, &0, &real.hash);
    assert_eq!(signed(words(&w.tab, &id)), real);
    // This key signs for the other tab, and the other key signs for this one.
    w.forged(&id, &signed(words(&w.tab, &second)));
    w.forged(&id, &w.voucher(&other, &id, DOLLAR, 1, 0));
    // Another contract with the same rules, another network, and words that are not for a voucher.
    let there = w.env.register(TabContract, (w.usdc.address.clone(),));
    let there = TabContractClient::new(&w.env, &there);
    w.forged(&id, &signed(words(&there, &id)));
    for place in [0, WORDS.len() as u32] {
        let mut text = words(&w.tab, &id);
        text.set(place, text.get_unchecked(place) ^ 1);
        w.forged(&id, &signed(text));
    }
    w.close(&id, &real, None).unwrap();
}

#[test]
fn nobody_can_take_more_than_there_is() {
    let (w, me) = (world(), pen(7));
    let id = w.open(&me);
    // Another tab lies in the same contract, and its dollars must stay there.
    w.open(&pen(8));
    for secret in [None, Some(SHOP)] {
        for (spent, more) in [
            (2 * DOLLAR + 1, 0),
            (2 * DOLLAR, 1),
            (i128::MAX, 1),
            (0, i128::MAX),
        ] {
            let v = w.voucher(&me, &id, spent, 1, more);
            assert_eq!(w.close(&id, &v, secret), Err(Error::TooMuch));
        }
        for (spent, more) in [(-1, 0), (DOLLAR, -1), (-1, 2)] {
            let v = w.voucher(&me, &id, spent, 1, more);
            assert_eq!(w.close(&id, &v, secret), Err(Error::BadAmount));
        }
    }
    // Everything, to the last cent.
    let v = w.voucher(&me, &id, 2 * DOLLAR - 1, u32::MAX, 1);
    w.close(&id, &v, Some(SHOP)).unwrap();
    assert_eq!(w.dollars(), (6 * DOLLAR, 2 * DOLLAR, 2 * DOLLAR));
}

#[test]
fn an_unused_tab_goes_back_whole_and_its_key_never_opens_another() {
    let (w, pen) = (world(), pen(9));
    let id = w.open(&pen);
    let old = w.voucher(&pen, &id, DOLLAR, 1, 0);
    // A secret without a voucher belongs to nothing.
    let stray = w.tab.try_close(&id, &None, &Some(w.secret(SHOP)));
    assert_eq!(stray, Err(Ok(Error::WrongSecret)));
    w.tab.close(&id, &None, &None);
    assert_eq!(w.dollars(), (10 * DOLLAR, 0, 0));
    // Otherwise the old voucher would be worth something again.
    let again = w
        .tab
        .try_open(&w.payer, &w.provider, &id, &DOLLAR, &(T0 + 86_400));
    assert_eq!(again, Err(Ok(Error::KeyUsed)));
    assert_eq!(w.close(&id, &old, None), Err(Error::Closed));
}

#[test]
fn the_payer_gets_everything_when_the_provider_never_comes() {
    let (w, pen) = (world(), pen(10));
    let id = w.open(&pen);
    w.later(86_399);
    assert_eq!(w.tab.try_refund(&id), Err(Ok(Error::TooEarly)));
    w.later(1);
    w.tab.refund(&id);
    assert_eq!(w.dollars(), (10 * DOLLAR, 0, 0));
    let v = w.voucher(&pen, &id, DOLLAR, 1, 0);
    assert_eq!(w.close(&id, &v, None), Err(Error::Closed));
    assert_eq!(w.tab.try_refund(&id), Err(Ok(Error::Closed)));
}

#[test]
fn a_payer_in_a_hurry_waits_one_hour_and_never_longer() {
    let (w, me) = (world(), pen(11));
    let id = w.open(&me);
    w.tab.hurry(&id);
    assert_eq!(w.tab.get(&id).unwrap().until, T0 + SHORTEST);
    // Saying it again does not move the hour, so nobody is kept waiting and nobody loses time.
    w.later(1_800);
    w.tab.hurry(&id);
    assert_eq!(w.tab.get(&id).unwrap().until, T0 + SHORTEST);
    assert_eq!(w.tab.try_refund(&id), Err(Ok(Error::TooEarly)));
    // The provider still comes and gets what it has earned.
    let v = w.voucher(&me, &id, 0, 0, DOLLAR);
    w.close(&id, &v, Some(SHOP)).unwrap();
    assert_eq!(w.dollars(), (9 * DOLLAR, DOLLAR, 0));

    let second = w.open(&pen(12));
    w.tab.hurry(&second);
    w.later(SHORTEST);
    w.tab.refund(&second);
    assert_eq!(w.dollars(), (9 * DOLLAR, DOLLAR, 0));
}

#[test]
fn an_account_that_takes_no_dollars_cannot_stop_the_provider() {
    let (w, pen) = (world(), pen(13));
    w.issuer.set_flag(IssuerFlags::RevocableFlag);
    let id = w.open(&pen);
    let line = StellarAssetClient::new(&w.env, &w.usdc.address);
    line.set_authorized(&w.payer, &false);
    let half = DOLLAR / 2;
    // Half a dollar was spent, one is on its way, and half a dollar should go back and cannot.
    w.close(&id, &w.voucher(&pen, &id, half, 5, DOLLAR), None)
        .unwrap();
    // The ledger does not say that anything went back.
    w.said(Settled {
        provider: w.provider.clone(),
        id: id.clone(),
        payer: w.payer.clone(),
        count: 5,
        spent: half,
        back: 0,
        owed: half,
        held: DOLLAR,
        secret: None,
    });
    assert_eq!(w.usdc.balance(&w.provider), half);
    let tab = w.tab.get(&id).unwrap();
    assert_eq!((tab.amount, tab.held), (DOLLAR + half, DOLLAR));
    assert!(w.tab.try_refund(&id).is_err());
    // Later it can, and the dollar on its way stays where it is.
    line.set_authorized(&w.payer, &true);
    w.tab.refund(&id);
    assert_eq!(w.dollars(), (8 * DOLLAR + half, half, DOLLAR));
    assert_eq!(w.tab.try_refund(&id), Err(Ok(Error::TooEarly)));
    w.tab.claim(&id, &w.secret(SHOP));
    assert_eq!(w.dollars(), (8 * DOLLAR + half, DOLLAR + half, 0));
    let tab = w.tab.get(&id).unwrap();
    assert_eq!((tab.amount, tab.held), (0, 0));

    // Nothing waits for a secret here, so there is nothing to give back. The rest belongs to the payer already.
    let second = w.open(&self::pen(16));
    line.set_authorized(&w.payer, &false);
    w.tab.close(&second, &None, &None);
    line.set_authorized(&w.payer, &true);
    assert_eq!(w.tab.try_give_back(&second), Err(Ok(Error::Closed)));
    w.tab.refund(&second);
    assert_eq!(w.tab.get(&second).unwrap().amount, 0);
}

#[test]
fn only_sensible_tabs_are_opened() {
    let w = world();
    let (key, nobody) = (w.secret(14), w.secret(99));
    let open =
        |amount: i128, until: u64| w.tab.try_open(&w.payer, &w.provider, &key, &amount, &until);
    for amount in [0, -1] {
        assert_eq!(open(amount, T0 + SHORTEST), Err(Ok(Error::BadAmount)));
    }
    for until in [0, T0 + SHORTEST - 1, T0 + LONGEST + 1, u64::MAX] {
        assert_eq!(open(DOLLAR, until), Err(Ok(Error::BadTime)), "{until}");
    }
    assert_eq!(open(DOLLAR, T0 + SHORTEST), Ok(Ok(())));
    let longest = w
        .tab
        .try_open(&w.payer, &w.provider, &nobody, &DOLLAR, &(T0 + LONGEST));
    assert_eq!(longest, Ok(Ok(())));
    let nobody = w.secret(98);
    assert_eq!(w.tab.get(&nobody), None);
    let missing = Err(Ok(Error::NotFound));
    assert_eq!(w.tab.try_close(&nobody, &None, &None), missing);
    assert_eq!(w.tab.try_refund(&nobody), missing);
    assert_eq!(w.tab.try_hurry(&nobody), missing);
    assert_eq!(w.tab.try_give_back(&nobody), missing);
    assert_eq!(w.tab.try_claim(&nobody, &key), missing);
    assert_eq!(w.tab.token(), w.usdc.address);
    w.tab.stay();
}

#[test]
fn the_right_person_has_to_sign() {
    let (w, pen) = (world(), pen(15));
    let id = w.open(&pen);
    assert_eq!(w.env.auths()[0].0, w.payer);
    let v = w.voucher(&pen, &id, 0, 0, DOLLAR);
    w.env.set_auths(&[]);
    assert!(w.tab.try_close(&id, &Some(v.clone()), &None).is_err());
    assert!(w.tab.try_hurry(&id).is_err());
    assert_eq!(w.dollars(), (8 * DOLLAR, 0, 2 * DOLLAR));
    w.env.mock_all_auths();
    w.tab.hurry(&id);
    assert_eq!(w.env.auths()[0].0, w.payer);
    w.close(&id, &v, None).unwrap();
    assert_eq!(w.env.auths()[0].0, w.provider);
    w.env.set_auths(&[]);
    assert!(w.tab.try_give_back(&id).is_err());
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
