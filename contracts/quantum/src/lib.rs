#![no_std]
//! A second owner key for a fingerprint account, of a kind that a quantum computer does not break: ML-DSA-65 (FIPS 204).
//!
//! A passkey signs with a curve (P-256). Its public key is on the ledger, and a large quantum computer could compute the
//! private one from it. With this contract an account can ask for two signatures at the same time: the passkey's and one of
//! ML-DSA. One without the other opens nothing, so breaking the curve is not enough any more, and neither is a mistake in
//! the new and still young mathematics.
//!
//! OpenZeppelin's smart accounts let every kind of key bring its own checker. This is one. The account keeps only the 32
//! bytes of SHA-256 of the long public key (1,952 bytes). The key itself comes along with each signature (3,309 bytes).
//!
//! What it does not do: the network's validators, the account that pays the fee and the issuer of the dollar still sign with
//! curves. It holds nothing, remembers nothing and has no owner.

use soroban_sdk::{contract, contractimpl, Bytes, BytesN, Env, Vec};

const KEY: u32 = 1_952;
const SIGNATURE: u32 = 3_309;
const DAY: u32 = 17_280;
const KEEP: u32 = 60 * DAY;

#[contract]
pub struct Quantum;

#[contractimpl]
impl Quantum {
    /// Whether the key behind `key_data` has signed these 32 bytes. `sig_data` is the public key and then the signature.
    /// False for another key or a wrong length. A wrong signature ends the whole call.
    pub fn verify(env: Env, hash: Bytes, key_data: BytesN<32>, sig_data: Bytes) -> bool {
        if sig_data.len() != KEY + SIGNATURE {
            return false;
        }
        let public_key = sig_data.slice(..KEY);
        if env.crypto().sha256(&public_key).to_bytes() != key_data {
            return false;
        }
        let (Ok(key), Ok(signature)) = (
            BytesN::<{ KEY as usize }>::try_from(public_key),
            BytesN::<{ SIGNATURE as usize }>::try_from(sig_data.slice(KEY..)),
        ) else {
            return false;
        };
        env.crypto()
            .ml_dsa_65_verify(&key, &hash, &signature, &Bytes::new(&env));
        true
    }

    /// Every key has one way to be written, so the same one can never count twice.
    pub fn canonicalize_key(_env: Env, key_data: BytesN<32>) -> Bytes {
        key_data.into()
    }
    pub fn batch_canonicalize_key(env: Env, key_data: Vec<BytesN<32>>) -> Vec<Bytes> {
        Vec::from_iter(&env, key_data.iter().map(|k| k.into()))
    }

    /// Pays two months of storage for the contract and its code. Anybody can call it.
    pub fn stay(env: Env) {
        env.deployer()
            .extend_ttl(env.current_contract_address(), KEEP - DAY, KEEP);
    }
}

#[cfg(test)]
mod test;
