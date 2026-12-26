import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';

/**
 * The browser's side of a passkey: ask for a signature, and check one. Nothing here knows about Stellar, and
 * nothing is sent anywhere.
 */
export type Assertion = { id: Uint8Array<ArrayBuffer>; authenticatorData: Uint8Array<ArrayBuffer>; clientData: Uint8Array<ArrayBuffer>; signature: Uint8Array<ArrayBuffer>; /** A second secret that this passkey makes from a question of ours (WebAuthn PRF). Null where the device cannot. */ extra: Uint8Array<ArrayBuffer> | null };

const own = (b: ArrayBuffer | Uint8Array): Uint8Array<ArrayBuffer> => Uint8Array.from(b instanceof Uint8Array ? b : new Uint8Array(b));
export const toBase64Url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const fromBase64Url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

type Prf = { prf?: { results?: { first?: ArrayBuffer } } };

/** Shows the prompt. With an id only that passkey may answer, without one the person picks. `extra` asks for the second secret. */
export async function askPasskey(challenge: Uint8Array, id?: Uint8Array, extra?: Uint8Array): Promise<Assertion> {
  const got = (await navigator.credentials.get({
    publicKey: {
      challenge: own(challenge),
      rpId: location.hostname,
      userVerification: 'required',
      timeout: 90_000,
      allowCredentials: id ? [{ type: 'public-key', id: own(id) }] : [],
      ...(extra ? { extensions: { prf: { eval: { first: own(extra) } } } as AuthenticationExtensionsClientInputs } : {}),
    },
  })) as PublicKeyCredential | null;
  if (!got) throw new Error('The device gave no answer.');
  const r = got.response as AuthenticatorAssertionResponse;
  const first = (got.getClientExtensionResults() as Prf).prf?.results?.first;
  return { extra: first ? own(first) : null, id: own(got.rawId), authenticatorData: own(r.authenticatorData), clientData: own(r.clientDataJSON), signature: compact(own(r.signature)) };
}

const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

/** Devices wrap the two numbers of a signature in DER. Stellar wants them bare, the second one in its lower half. */
export function compact(der: Uint8Array): Uint8Array<ArrayBuffer> {
  const bad = () => new Error('The device gave a signature we cannot read.');
  if (der[0] !== 0x30 || der[1] !== der.length - 2) throw bad();
  const read = (at: number): [bigint, number] => {
    const size = der[at + 1] ?? 0;
    const bytes = der.slice(at + 2, at + 2 + size);
    if (der[at] !== 0x02 || size < 1 || size > 33 || bytes.length !== size) throw bad();
    return [bytes.reduce((n, b) => (n << 8n) | BigInt(b), 0n), at + 2 + size];
  };
  const [r, next] = read(2);
  const [s, end] = read(next);
  if (end !== der.length || r < 1n || r >= ORDER || s < 1n || s >= ORDER) throw bad();
  const low = s > ORDER / 2n ? ORDER - s : s;
  return Uint8Array.from((r.toString(16).padStart(64, '0') + low.toString(16).padStart(64, '0')).match(/../g)!, (x) => parseInt(x, 16));
}

/** Whether this answer was really made for this challenge, on this site, by the owner of this public key. */
export async function proves(a: Assertion, challenge: Uint8Array, publicKey: Uint8Array, site = { host: location.hostname, origin: location.origin }): Promise<boolean> {
  const said = JSON.parse(new TextDecoder().decode(a.clientData)) as { type?: string; challenge?: string; origin?: string };
  const forUs = said.type === 'webauthn.get' && said.challenge === toBase64Url(challenge) && said.origin === site.origin;
  const place = sha256(utf8ToBytes(site.host)).every((b, i) => a.authenticatorData[i] === b);
  // Bit 0: somebody was there. Bit 2: the device checked who.
  const checked = ((a.authenticatorData[32] ?? 0) & 0b101) === 0b101;
  if (!forUs || !place || !checked) return false;
  const key = await crypto.subtle.importKey('raw', own(publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, a.signature, own(concatBytes(a.authenticatorData, sha256(a.clientData))));
}
