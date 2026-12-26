extern crate std;
use super::*;
use ml_dsa::{EncodedSignature, MlDsa65, SigningKey};
use soroban_sdk::vec;
use std::vec::Vec as Bag;

struct World {
    env: Env,
    quantum: QuantumClient<'static>,
}
fn world() -> World {
    let env = Env::default();
    let quantum = QuantumClient::new(&env, &env.register(Quantum, ()));
    World { env, quantum }
}
fn key(n: u8) -> SigningKey<MlDsa65> {
    SigningKey::from_seed(&[n; 32].into())
}
fn public(k: &SigningKey<MlDsa65>) -> Bag<u8> {
    k.expanded_key().verifying_key().encode().to_vec()
}
impl World {
    fn bytes(&self, b: &[u8]) -> Bytes {
        Bytes::from_slice(&self.env, b)
    }
    fn id(&self, k: &SigningKey<MlDsa65>) -> BytesN<32> {
        self.env.crypto().sha256(&self.bytes(&public(k))).to_bytes()
    }
    /// The public key, and then its signature with this context.
    fn sign(&self, k: &SigningKey<MlDsa65>, text: &[u8], context: &[u8]) -> Bytes {
        let s: EncodedSignature<MlDsa65> = k
            .expanded_key()
            .sign_deterministic(text, context)
            .unwrap()
            .encode();
        let mut all = self.bytes(&public(k));
        all.append(&self.bytes(&s));
        all
    }
    fn good(&self, text: &[u8], id: &BytesN<32>, signed: &Bytes) -> bool {
        let answer = self.quantum.try_verify(&self.bytes(text), id, signed);
        matches!(answer, Ok(Ok(true)))
    }
}

#[test]
fn the_right_key_opens() {
    let (w, k) = (world(), key(1));
    let signed = w.sign(&k, &[5; 32], b"");
    assert_eq!(signed.len(), 5_261);
    w.env.cost_estimate().budget().reset_default();
    assert!(w.good(&[5; 32], &w.id(&k), &signed));
    let work = w.env.cost_estimate().budget().cpu_instruction_cost();
    std::println!("{work} instructions");
    assert!(work < 10_000_000);
}

#[test]
fn everything_else_stays_out() {
    let (w, k, other) = (world(), key(2), key(3));
    let signed = w.sign(&k, &[5; 32], b"");
    let id = w.id(&k);
    // Something else was signed, or the same thing for another purpose.
    assert!(!w.good(&[6; 32], &id, &signed));
    assert!(!w.good(&[5; 32], &id, &w.sign(&k, &[5; 32], b"else")));
    // Another key with its own good signature, for this account and with this key's name.
    let theirs = w.sign(&other, &[5; 32], b"");
    assert!(w.good(&[5; 32], &w.id(&other), &theirs));
    assert!(!w.good(&[5; 32], &id, &theirs));
    // This key's public half with the other one's signature.
    let mut mixed = signed.slice(..KEY);
    mixed.append(&theirs.slice(KEY..));
    assert!(!w.good(&[5; 32], &id, &mixed));
    // One wrong bit anywhere: in the key, at the start and at the end of the signature.
    for place in [0, KEY - 1, KEY, KEY + SIGNATURE - 1] {
        let mut wrong = signed.clone();
        wrong.set(place, wrong.get_unchecked(place) ^ 1);
        assert!(!w.good(&[5; 32], &id, &wrong), "{place}");
    }
    // Wrong lengths give a plain no.
    let mut long = signed.clone();
    long.push_back(0);
    for short in [w.bytes(&[]), signed.slice(..KEY), signed.slice(1..), long] {
        assert!(!w.quantum.verify(&w.bytes(&[5; 32]), &id, &short));
    }
}

#[test]
fn a_key_has_one_name() {
    let w = world();
    let (a, b) = (w.id(&key(4)), w.id(&key(5)));
    let plain: Bytes = a.clone().into();
    assert_eq!(w.quantum.canonicalize_key(&a), plain);
    assert_eq!(
        w.quantum
            .batch_canonicalize_key(&vec![&w.env, a.clone(), b.clone()]),
        vec![&w.env, plain, b.into()]
    );
    w.quantum.stay();
}
