//! Reads a Lightning bill (BOLT 11) inside the contract.
//!
//! A bill is signed by the shop's own Lightning node. So the contract does not have to believe the payer, the provider or a
//! server about what is being paid: it takes the hash, the amount and the date from the text that the shop has signed, and
//! works out from the signature whose node that was.
//!
//! The rules are those of a careful Lightning wallet. A field that must be there once is there once. A bill with a wrong
//! checksum, a wrong length or a wrong signature is no bill.

use soroban_sdk::{contracterror, contracttype, Bytes, BytesN, Env};

/// Room for a long description and dozens of private routes. Longer than that, it is no bill for a shop.
pub const LONGEST: usize = 4_096;
/// 64 bytes of signature and one of recovery id, in letters of five bits.
const SIGNATURE: usize = 104;
const DATE: usize = 7;
const CHECKSUM: usize = 6;
/// When a bill does not say how long it lasts.
const HOUR: u64 = 3_600;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum BillError {
    /// This is not a Lightning bill.
    NotABill = 40,
    /// A letter is wrong or missing.
    WrongChecksum = 41,
    /// The amount cannot be read, or it is less than a thousandth of a satoshi.
    BadBillAmount = 42,
    /// A field is missing, doubled or has the wrong length.
    BadField = 43,
    /// The shop's node did not sign this.
    BadSignature = 44,
}

/// The Bitcoin network on which a bill can be paid.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Bitcoin {
    Main = 0,
    /// Signet and Mutinynet share one prefix.
    Signet = 1,
    Test = 2,
    Regtest = 3,
}

/// What the shop's node has signed.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Bill {
    /// Whoever pays the bill learns the secret behind this hash.
    pub hash: BytesN<32>,
    /// The public key of the node that signed it, and that gets the money.
    pub node: BytesN<33>,
    /// Thousandths of a satoshi. Zero when the shop left the amount open.
    pub msat: u64,
    /// SHA-256 of what the bill says it is for.
    pub about: BytesN<32>,
    pub made: u64,
    pub ends: u64,
    pub bitcoin: Bitcoin,
}

/// Five bits for every letter, and 255 for what is no letter of a bill.
const LETTERS: [u8; 128] = {
    let mut t = [255; 128];
    let order = b"qpzry9x8gf2tvdw0s3jn54khce6mua7l";
    let mut i = 0;
    while i < 32 {
        t[order[i] as usize] = i as u8;
        i += 1;
    }
    t
};

/// Reads a bill in small letters. The text comes from the payer, and nothing in it counts before the signature fits.
pub fn read(env: &Env, text: &Bytes) -> Result<Bill, BillError> {
    let len = text.len() as usize;
    if len > LONGEST {
        return Err(BillError::NotABill);
    }
    let mut room = [0u8; LONGEST];
    let text = {
        text.copy_into_slice(&mut room[..len]);
        &mut room[..len]
    };

    // `lntbs20u` + `1` + letters of five bits. The last `1` is the border, because no letter after it can be a `1`.
    let border = text
        .iter()
        .rposition(|c| *c == b'1')
        .ok_or(BillError::NotABill)?;
    let (prefix, rest) = text.split_at_mut(border);
    let (bitcoin, msat) = amount(prefix)?;
    let words = &mut rest[1..];
    for w in words.iter_mut() {
        *w = *LETTERS.get(*w as usize).unwrap_or(&255);
        if *w == 255 {
            return Err(BillError::WrongChecksum);
        }
    }
    if !checksum_fits(prefix, words) {
        return Err(BillError::WrongChecksum);
    }
    let end = words.len() - CHECKSUM;
    if end < DATE + SIGNATURE {
        return Err(BillError::BadField);
    }
    let (body, signature) = words[..end].split_at(end - SIGNATURE);
    let made = number(&body[..DATE]);
    let f = fields(&body[DATE..])?;

    let about = match f.about {
        About::Text(d) => env.crypto().sha256(&pack(env, d, false)).to_bytes(),
        About::Hash(h) => bytes32(env, h),
    };
    Ok(Bill {
        hash: bytes32(env, f.hash),
        node: signer(env, prefix, body, signature, f.node)?,
        msat,
        about,
        made,
        ends: made.saturating_add(f.lasts),
        bitcoin,
    })
}

/// The network and the amount in front of the border: `lnbc`, `lntbs20u`, `lnbc9678785340p`.
fn amount(prefix: &[u8]) -> Result<(Bitcoin, u64), BillError> {
    let (bitcoin, rest) = [
        (&b"lnbcrt"[..], Bitcoin::Regtest),
        (b"lntbs", Bitcoin::Signet),
        (b"lnbc", Bitcoin::Main),
        (b"lntb", Bitcoin::Test),
    ]
    .into_iter()
    .find_map(|(p, b)| prefix.strip_prefix(p).map(|rest| (b, rest)))
    .ok_or(BillError::NotABill)?;
    if rest.is_empty() {
        return Ok((bitcoin, 0));
    }
    // Millisatoshi in one unit, times ten, because `p` is a tenth of one.
    let (digits, unit) = match rest.split_last().unwrap() {
        (b'm', d) => (d, 1_000_000_000),
        (b'u', d) => (d, 1_000_000),
        (b'n', d) => (d, 1_000),
        (b'p', d) => (d, 1),
        _ => (rest, 1_000_000_000_000),
    };
    if digits.is_empty() {
        return Err(BillError::BadBillAmount);
    }
    let mut n: u64 = 0;
    for d in digits {
        if !d.is_ascii_digit() {
            return Err(BillError::BadBillAmount);
        }
        n = n
            .checked_mul(10)
            .and_then(|n| n.checked_add((d - b'0') as u64))
            .ok_or(BillError::BadBillAmount)?;
    }
    let tenths = n.checked_mul(unit).ok_or(BillError::BadBillAmount)?;
    if tenths == 0 || tenths % 10 != 0 {
        return Err(BillError::BadBillAmount);
    }
    Ok((bitcoin, tenths / 10))
}

/// The checksum of bech32 (BIP 173). It finds typing mistakes. Forgery is what the signature is for.
fn checksum_fits(prefix: &[u8], words: &[u8]) -> bool {
    let mut sum: u32 = 1;
    let mut add = |v: u8| {
        let top = sum >> 25;
        sum = (sum & 0x1ff_ffff) << 5 ^ v as u32;
        for (i, g) in [
            0x3b6a_57b2,
            0x2650_8e6d,
            0x1ea1_19fa,
            0x3d42_33dd,
            0x2a14_62b3,
        ]
        .into_iter()
        .enumerate()
        {
            if top >> i & 1 == 1 {
                sum ^= g;
            }
        }
    };
    prefix.iter().for_each(|c| add(c >> 5));
    add(0);
    prefix.iter().for_each(|c| add(c & 31));
    words.iter().for_each(|w| add(*w));
    sum == 1
}

enum About<'a> {
    Text(&'a [u8]),
    Hash(&'a [u8]),
}
struct Fields<'a> {
    hash: &'a [u8],
    about: About<'a>,
    node: Option<&'a [u8]>,
    lasts: u64,
}

/// Walks through the fields: one letter for the kind, two for the length, and the content.
fn fields(mut rest: &[u8]) -> Result<Fields<'_>, BillError> {
    let (mut hash, mut secret, mut text, mut text_hash, mut node, mut lasts) =
        (None, None, None, None, None, None);
    while !rest.is_empty() {
        let [kind, high, low, more @ ..] = rest else {
            return Err(BillError::BadField);
        };
        let len = *high as usize * 32 + *low as usize;
        if more.len() < len {
            return Err(BillError::BadField);
        }
        let (content, after) = more.split_at(len);
        rest = after;
        let (place, wanted) = match kind {
            1 => (&mut hash, 52),                      // p
            16 => (&mut secret, 52),                   // s
            23 => (&mut text_hash, 52),                // h
            19 => (&mut node, 53),                     // n
            13 => (&mut text, len),                    // d
            6 if lasts.is_none() => (&mut lasts, len), // x
            _ => continue,
        };
        // Twice the same field could make two readers see two different bills.
        if len != wanted || place.is_some() {
            return Err(BillError::BadField);
        }
        *place = Some(content);
    }
    let about = match (text, text_hash) {
        (Some(d), None) => About::Text(d),
        (None, Some(h)) => About::Hash(h),
        _ => return Err(BillError::BadField),
    };
    // Without a payment secret somebody on the way could answer for the shop. No wallet pays such a bill.
    secret.ok_or(BillError::BadField)?;
    Ok(Fields {
        hash: hash.ok_or(BillError::BadField)?,
        about,
        node,
        lasts: lasts.map_or(HOUR, number),
    })
}

/// Whose node signed this. The signature is over the text in front of it, so one changed letter leads to another key.
fn signer(
    env: &Env,
    prefix: &[u8],
    body: &[u8],
    signature: &[u8],
    named: Option<&[u8]>,
) -> Result<BytesN<33>, BillError> {
    let mut signed = Bytes::from_slice(env, prefix);
    signed.append(&pack(env, body, true));
    let digest = env.crypto().sha256(&signed);

    let mut sig = [0u8; 65];
    unpack(signature, &mut sig, false);
    let mut recovery = sig[64] as u32;
    let mut rs = [0u8; 64];
    rs.copy_from_slice(&sig[..64]);
    if recovery > 3 {
        return Err(BillError::BadSignature);
    }
    if lower(&mut rs) {
        // The other half of the curve says the same with the other sign. With a named key only one of the two counts.
        if named.is_some() {
            return Err(BillError::BadSignature);
        }
        recovery ^= 1;
    }
    let point = env
        .crypto()
        .secp256k1_recover(&digest, &BytesN::from_array(env, &rs), recovery)
        .to_array();
    let mut key = [0u8; 33];
    key[0] = 2 + (point[64] & 1);
    key[1..].copy_from_slice(&point[1..33]);
    if let Some(n) = named {
        let mut said = [0u8; 33];
        unpack(n, &mut said, false);
        if said != key {
            return Err(BillError::BadSignature);
        }
    }
    Ok(BytesN::from_array(env, &key))
}

/// Half of the order of secp256k1, and the order. The network takes only the smaller of the two values of `s`.
const HALF: [u8; 32] = [
    0x7f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    0x5d, 0x57, 0x6e, 0x73, 0x57, 0xa4, 0x50, 0x1d, 0xdf, 0xe9, 0x2f, 0x46, 0x68, 0x1b, 0x20, 0xa0,
];
const ORDER: [u8; 32] = [
    0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xfe,
    0xba, 0xae, 0xdc, 0xe6, 0xaf, 0x48, 0xa0, 0x3b, 0xbf, 0xd2, 0x5e, 0x8c, 0xd0, 0x36, 0x41, 0x41,
];
/// Turns a large `s` into the small one that says the same. True when it had to.
fn lower(rs: &mut [u8; 64]) -> bool {
    let s = &mut rs[32..];
    if *s <= HALF[..] || *s >= ORDER[..] {
        return false;
    }
    let mut borrow = 0;
    for i in (0..32).rev() {
        let d = ORDER[i] as i32 - s[i] as i32 - borrow;
        borrow = (d < 0) as i32;
        s[i] = d as u8;
    }
    true
}

fn number(words: &[u8]) -> u64 {
    // Longer than twelve letters is later than any clock.
    if words.len() > 12 {
        return words
            .iter()
            .fold(0u64, |n, w| n.saturating_mul(32).saturating_add(*w as u64));
    }
    words.iter().fold(0, |n, w| n << 5 | *w as u64)
}

/// Letters of five bits into bytes of eight. The rest that does not fill a byte is dropped, or kept with zeros behind it.
/// Returns how many bytes that made.
fn unpack(words: &[u8], out: &mut [u8], keep: bool) -> usize {
    let (mut held, mut bits, mut n) = (0u32, 0, 0);
    for w in words {
        held = held << 5 | *w as u32;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out[n] = (held >> bits) as u8;
            n += 1;
        }
    }
    if keep && bits > 0 {
        out[n] = (held << (8 - bits)) as u8;
        n += 1;
    }
    n
}
fn pack(env: &Env, words: &[u8], keep: bool) -> Bytes {
    let mut room = [0u8; LONGEST * 5 / 8 + 1];
    let n = unpack(words, &mut room, keep);
    Bytes::from_slice(env, &room[..n])
}
fn bytes32(env: &Env, words: &[u8]) -> BytesN<32> {
    let mut out = [0u8; 32];
    unpack(words, &mut out, false);
    BytesN::from_array(env, &out)
}
