// A second owner key that a quantum computer does not break (ML-DSA-65, FIPS 204). The account then asks for the passkey and
// for this key at the same time. The contract `contracts/quantum` checks its signatures.
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes } from "@noble/hashes/utils.js";
import { Address, xdr } from "@stellar/stellar-sdk";
import type { AccountKey } from "./allowance.ts";

export interface QuantumKey extends AccountKey {
  /** SHA-256 of the public key. This is all that the account stores. */
  name: Uint8Array;
}

/** The key as the account knows it. */
export const quantumArg = (checker: string, name: Uint8Array): xdr.ScVal =>
  xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("External"), new Address(checker).toScVal(), xdr.ScVal.scvBytes(name)]);

/** Makes the key from 32 secret bytes. The same bytes always give the same key, so nothing else has to be kept. */
export async function quantumKey(checker: string, seed: Uint8Array): Promise<QuantumKey> {
  // Loaded only by those who use it.
  const { ml_dsa65 } = await import("@noble/post-quantum/ml-dsa.js");
  const { publicKey, secretKey } = ml_dsa65.keygen(seed);
  const name = sha256(publicKey);
  return { name, signer: quantumArg(checker, name), sign: (digest) => concatBytes(publicKey, ml_dsa65.sign(digest, secretKey)) };
}

const KEY_BYTES = 1_952;
/** Checks a signature the way the contract does: the public key in front has to be the one with this name. */
export async function checkQuantum(name: Uint8Array, digest: Uint8Array, signed: Uint8Array): Promise<boolean> {
  const { ml_dsa65 } = await import("@noble/post-quantum/ml-dsa.js");
  const publicKey = signed.slice(0, KEY_BYTES);
  return signed.length === KEY_BYTES + 3_309 && sha256(publicKey).every((b, i) => b === name[i]) && ml_dsa65.verify(signed.slice(KEY_BYTES), digest, publicKey);
}
