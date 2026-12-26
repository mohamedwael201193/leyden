import { p256 } from '@noble/curves/nist.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { expect, test } from 'vitest';

import { compact, fromBase64Url, proves, toBase64Url, type Assertion } from '../src/lib/webauthn';

const site = { host: 'leyden.example', origin: 'https://leyden.example' };
const { secretKey, publicKey } = p256.keygen();
const open = p256.getPublicKey(secretKey, false);
const challenge = crypto.getRandomValues(new Uint8Array(32));

/** What a real device would answer, with single facts changed. */
function answer(change: { type?: string; challenge?: Uint8Array; origin?: string; host?: string; flags?: number; key?: Uint8Array } = {}): Assertion {
  const clientData = Uint8Array.from(utf8ToBytes(JSON.stringify({ type: change.type ?? 'webauthn.get', challenge: toBase64Url(change.challenge ?? challenge), origin: change.origin ?? site.origin })));
  const authenticatorData = Uint8Array.from(concatBytes(sha256(utf8ToBytes(change.host ?? site.host)), new Uint8Array([change.flags ?? 0b101, 0, 0, 0, 1])));
  const der = p256.sign(concatBytes(authenticatorData, sha256(clientData)), change.key ?? secretKey, { format: 'der' });
  return { extra: null, id: new Uint8Array([1]), clientData, authenticatorData, signature: compact(der) };
}

test('a real answer proves the owner', async () => {
  expect(publicKey).toHaveLength(33);
  expect(await proves(answer(), challenge, open, site)).toBe(true);
});

test('an answer for another question, site or person proves nothing', async () => {
  const wrong = [
    answer({ challenge: new Uint8Array(32) }),
    answer({ origin: 'https://leyden.evil' }),
    answer({ host: 'leyden.evil' }),
    answer({ type: 'webauthn.create' }),
    answer({ flags: 0b001 }),
    answer({ key: p256.keygen().secretKey }),
  ];
  for (const a of wrong) expect(await proves(a, challenge, open, site)).toBe(false);
});

test('signatures come out bare and in the half that Stellar accepts', () => {
  for (let i = 0; i < 40; i++) {
    const message = crypto.getRandomValues(new Uint8Array(20));
    const der = p256.sign(message, secretKey, { format: 'der', lowS: false });
    const bare = compact(der);
    expect(bare).toHaveLength(64);
    expect(p256.verify(bare, message, open, { lowS: true })).toBe(true);
  }
  expect(() => compact(new Uint8Array([0x30, 2, 0, 0]))).toThrow(/cannot read/);
  expect(() => compact(new Uint8Array(64))).toThrow(/cannot read/);
});

test('ids survive the trip through text', () => {
  for (const n of [1, 16, 31, 64]) {
    const id = crypto.getRandomValues(new Uint8Array(n));
    expect(fromBase64Url(toBase64Url(id))).toEqual(id);
  }
});
