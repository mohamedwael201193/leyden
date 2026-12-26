//! The bill reader against the examples of the specification, against another implementation, and against broken bills.
extern crate std;
use crate::bill::{self, Bill, BillError, Bitcoin};
use soroban_sdk::{testutils::EnvTestConfig, Bytes, Env};
use std::{format, panic, string::String, string::ToString, vec::Vec};

/// Written by our TypeScript reader from the examples of BOLT 11, so the two readers are compared as well.
const EXAMPLES: &str = include_str!("bills.txt");

fn env() -> Env {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.cost_estimate().budget().reset_unlimited();
    env
}
fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}
/// `None` when the network itself refused the signature.
fn read(env: &Env, text: &str) -> Option<Result<Bill, BillError>> {
    let bytes = Bytes::from_slice(env, text.as_bytes());
    panic::catch_unwind(panic::AssertUnwindSafe(|| bill::read(env, &bytes))).ok()
}

#[test]
fn every_example_of_the_specification_reads_as_it_should() {
    let env = env();
    let (mut good, mut bad) = (0, 0);
    for line in EXAMPLES.lines() {
        let w: Vec<&str> = line.split(' ').collect();
        if w[0] == "bad" {
            // The contract does not route, so features that only a paying node needs are the provider's business.
            if w[2] == "unknown_feature" {
                continue;
            }
            assert!(
                !matches!(read(&env, w[3]), Some(Ok(_))),
                "{} was taken",
                w[1]
            );
            bad += 1;
            continue;
        }
        let b = read(&env, w[8])
            .unwrap()
            .unwrap_or_else(|e| panic!("{}: {e:?}", w[1]));
        let network = match b.bitcoin {
            Bitcoin::Main => "mainnet",
            Bitcoin::Signet => "signet",
            Bitcoin::Test => "testnet",
            Bitcoin::Regtest => "regtest",
        };
        let ours = [
            hex(&b.hash.to_array()),
            hex(&b.node.to_array()),
            b.msat.to_string(),
            b.made.to_string(),
            b.ends.to_string(),
            network.to_string(),
        ];
        assert_eq!(
            ours.iter().map(|s| s.as_str()).collect::<Vec<_>>(),
            w[2..8],
            "{}",
            w[1]
        );
        good += 1;
    }
    assert_eq!((good, bad), (16, 14));
}

#[test]
fn one_wrong_letter_anywhere_is_no_bill() {
    let env = env();
    let bill = EXAMPLES
        .lines()
        .find(|l| l.starts_with("good coffee"))
        .unwrap()
        .split(' ')
        .next_back()
        .unwrap();
    let truth = read(&env, bill).unwrap().unwrap();
    for i in 0..bill.len() {
        let mut b = bill.as_bytes().to_vec();
        b[i] = if b[i] == b'q' { b'p' } else { b'q' };
        let broken = String::from_utf8(b).unwrap();
        assert!(!matches!(read(&env, &broken), Some(Ok(_))), "letter {i}");
        // And with a checksum that fits again, it is another node's bill at best. Never this one with another content.
        if i >= bill.len() - 6 {
            continue;
        }
        if let Some(Ok(other)) = read(&env, &mend(&broken)) {
            assert_ne!(other.node, truth.node, "letter {i}");
        }
    }
}

/// The same bill with the other of the two signatures that say the same. Some wallets write it, and the network of Stellar
/// takes only the first kind, so the reader has to turn it round.
#[test]
fn the_other_form_of_a_signature_means_the_same() {
    use bitcoin::secp256k1::SecretKey;
    let env = env();
    for n in 0..300u64 {
        let bill = sign(
            1 + (n % 200) as u8,
            [n as u8; 32],
            1_000 + n,
            1_798_000_000 + n,
            3_600,
        );
        let truth = read(&env, &bill).unwrap().unwrap();
        let (body, sum) = bill.split_at(bill.len() - 6);
        let (body, signature) = body.split_at(body.len() - 104);
        let words: Vec<bech32::Fe32> = signature
            .chars()
            .map(|c| bech32::Fe32::from_char(c).unwrap())
            .collect();
        use bech32::primitives::iter::{ByteIterExt, Fe32IterExt};
        let mut bytes: Vec<u8> = words.into_iter().fes_to_bytes().collect();
        let other = SecretKey::from_slice(&bytes[32..64]).unwrap().negate();
        bytes[32..64].copy_from_slice(&other[..]);
        bytes[64] ^= 1;
        let signature: String = bytes
            .into_iter()
            .bytes_to_fes()
            .map(|f| f.to_char())
            .collect();
        let again = read(&env, &mend(&format!("{body}{signature}{sum}"))).unwrap();
        assert_eq!(again.unwrap(), truth, "bill {n}");
    }
}

#[test]
fn the_longest_bill_is_read_and_one_letter_more_is_not() {
    let env = env();
    let mut seen = (false, false);
    // Digits of the amount move the length by one letter, and the text by one or two.
    for (letters, msat) in (500..639).flat_map(|n| [1_000, 11_000, 111_000].map(|m| (n, m))) {
        let bill = sign_with(
            9,
            [1; 32],
            msat,
            1_798_000_000,
            3_600,
            &"a".repeat(letters),
            35,
        );
        if bill.len() == bill::LONGEST {
            seen.0 = matches!(read(&env, &bill), Some(Ok(_)));
        }
        if bill.len() == bill::LONGEST + 1 {
            seen.1 = matches!(read(&env, &bill), Some(Err(BillError::NotABill)));
        }
    }
    assert_eq!(seen, (true, true));
}

/// Puts a checksum that fits under a bill, the way a forger would.
fn mend(text: &str) -> String {
    let Some(at) = text.rfind('1') else {
        return text.to_string();
    };
    let Ok(hrp) = bech32::Hrp::parse(&text[..at]) else {
        return text.to_string();
    };
    let words = text[at + 1..text.len() - 6]
        .chars()
        .map(|c| bech32::Fe32::from_char(c).unwrap());
    use bech32::primitives::iter::Fe32IterExt;
    words
        .with_checksum::<bech32::Bech32>(&hrp)
        .chars()
        .collect()
}

/// Two thousand bills made and read by rust-lightning, the library behind many Lightning wallets.
#[test]
fn another_implementation_says_the_same() {
    use bitcoin::{
        hashes::{sha256, Hash},
        secp256k1::{Secp256k1, SecretKey},
    };
    use lightning_invoice::{
        Bolt11Invoice, Currency, InvoiceBuilder, RouteHint, RouteHintHop, RoutingFees,
    };
    use lightning_types::payment::PaymentSecret;
    let env = env();
    let curve = Secp256k1::new();
    let mut seed = 7u64;
    let mut roll = |sides: u64| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed % sides
    };
    for round in 0..2_000u32 {
        let key = SecretKey::from_slice(&[(1 + roll(250)) as u8; 32]).unwrap();
        let net = [
            Currency::Bitcoin,
            Currency::Signet,
            Currency::BitcoinTestnet,
            Currency::Regtest,
        ][roll(4) as usize]
            .clone();
        let mut hash = [0u8; 32];
        hash.iter_mut().for_each(|b| *b = roll(256) as u8);
        let made = 1_600_000_000 + roll(1_000_000_000);
        let words: String = (0..roll(200))
            .map(|_| char::from(b'a' + roll(26) as u8))
            .collect();
        let b = InvoiceBuilder::new(net);
        let (hop, hops, lasts, msat) = (
            key.public_key(&curve),
            roll(4),
            roll(3) * 40_000,
            roll(3) * roll(90_000_000_000),
        );
        macro_rules! finish {
            ($b:expr) => {{
                let mut b = $b
                    .payment_hash(sha256::Hash::from_byte_array(hash))
                    .duration_since_epoch(core::time::Duration::from_secs(made))
                    .min_final_cltv_expiry_delta(18 + roll(500))
                    .payment_secret(PaymentSecret([(round % 256) as u8; 32]));
                if msat > 0 {
                    b = b.amount_milli_satoshis(msat);
                }
                if lasts > 0 {
                    b = b.expiry_time(core::time::Duration::from_secs(lasts));
                }
                if roll(2) == 0 {
                    b = b.payee_pub_key(hop);
                }
                for i in 0..hops {
                    b = b.private_route(RouteHint(std::vec![RouteHintHop {
                        src_node_id: hop,
                        short_channel_id: i,
                        fees: RoutingFees {
                            base_msat: 1,
                            proportional_millionths: 2
                        },
                        cltv_expiry_delta: 40,
                        htlc_minimum_msat: None,
                        htlc_maximum_msat: None,
                    }]));
                }
                b.build_signed(|m| curve.sign_ecdsa_recoverable(m, &key))
                    .unwrap()
            }};
        }
        let bill: Bolt11Invoice = if roll(3) == 0 {
            finish!(b.description_hash(sha256::Hash::hash(words.as_bytes())))
        } else {
            finish!(b.description(words.clone()))
        };
        let text = bill.to_string();
        let ours = read(&env, &text)
            .unwrap()
            .unwrap_or_else(|e| panic!("{e:?} {text}"));
        assert_eq!(ours.hash.to_array(), hash);
        assert_eq!(
            ours.node.to_array(),
            bill.recover_payee_pub_key().serialize()
        );
        assert_eq!(
            ours.msat,
            bill.amount_milli_satoshis().unwrap_or(0),
            "{text}"
        );
        assert_eq!(ours.made, made);
        assert_eq!(ours.ends, made + bill.expiry_time().as_secs());
        assert_eq!(
            ours.about.to_array(),
            sha256::Hash::hash(words.as_bytes()).to_byte_array()
        );
    }
}

/// The public key of that node.
pub fn node_of(node: u8) -> [u8; 33] {
    use bitcoin::secp256k1::{Secp256k1, SecretKey};
    SecretKey::from_slice(&[node; 32])
        .unwrap()
        .public_key(&Secp256k1::new())
        .serialize()
}

/// A bill for this hash, signed by a node with this key, on signet.
pub fn sign(node: u8, hash: [u8; 32], msat: u64, made: u64, lasts: u64) -> String {
    sign_with(node, hash, msat, made, lasts, "Two flat whites", 0)
}

/// `hops` makes the bill longer: the way to a shop whose channels are not public.
fn sign_with(
    node: u8,
    hash: [u8; 32],
    msat: u64,
    made: u64,
    lasts: u64,
    about: &str,
    hops: usize,
) -> String {
    use bitcoin::{
        hashes::{sha256, Hash},
        secp256k1::{Secp256k1, SecretKey},
    };
    use lightning_invoice::{Currency, InvoiceBuilder, RouteHint, RouteHintHop, RoutingFees};
    let (curve, key) = (
        Secp256k1::new(),
        SecretKey::from_slice(&[node; 32]).unwrap(),
    );
    let mut b = InvoiceBuilder::new(Currency::Signet)
        .description(about.to_string())
        .payment_hash(sha256::Hash::from_byte_array(hash))
        .duration_since_epoch(core::time::Duration::from_secs(made))
        .min_final_cltv_expiry_delta(18)
        .payment_secret(lightning_types::payment::PaymentSecret([5; 32]))
        .expiry_time(core::time::Duration::from_secs(lasts));
    if msat > 0 {
        b = b.amount_milli_satoshis(msat);
    }
    if hops > 0 {
        let hop = RouteHintHop {
            src_node_id: key.public_key(&curve),
            short_channel_id: 7,
            fees: RoutingFees {
                base_msat: 1,
                proportional_millionths: 1,
            },
            cltv_expiry_delta: 40,
            htlc_minimum_msat: None,
            htlc_maximum_msat: None,
        };
        for part in std::vec![hop; hops].chunks(5) {
            b = b.private_route(RouteHint(part.to_vec()));
        }
    }
    b.build_signed(|m| curve.sign_ecdsa_recoverable(m, &key))
        .unwrap()
        .to_string()
}
