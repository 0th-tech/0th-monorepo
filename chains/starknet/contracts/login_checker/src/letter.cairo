use core::poseidon::poseidon_hash_span;

#[derive(Drop, Debug, PartialEq)]
pub struct Claims {
    pub iss: ByteArray,
    pub aud: ByteArray,
    pub sub: ByteArray,
    pub nonce: ByteArray,
    pub exp: u64,
}

/// The payload of `header.payload`, the part the seal covers. The header is not read: only RS256
/// is checked, so `alg` changes nothing
pub fn payload(signed: @ByteArray) -> ByteArray {
    let mut dot: Option<u32> = None;
    for i in 0..signed.len() {
        if signed.at(i).unwrap() == '.' {
            assert(dot.is_none(), 'invalid letter');
            dot = Some(i);
        }
    }
    base64url_decode(signed, dot.expect('invalid letter') + 1)
}

/// Unpadded base64url, as in a JWT, from byte `start` of input to its end
pub fn base64url_decode(input: @ByteArray, start: u32) -> ByteArray {
    assert((input.len() - start) % 4 != 1, 'invalid base64url');
    let mut out: ByteArray = "";
    let mut acc: u32 = 0;
    let mut bits: u32 = 0;
    for i in start..input.len() {
        acc = acc * 64 + sextet(input.at(i).unwrap());
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            let (byte, rest) = DivRem::div_rem(acc, pow2(bits));
            out.append_byte(byte.try_into().unwrap());
            acc = rest;
        }
    }
    // Leftover bits are padding; the seal covers the encoded text, so they cannot be swapped
    out
}

fn sextet(c: u8) -> u32 {
    let v = if c >= 'A' && c <= 'Z' {
        c - 'A'
    } else if c >= 'a' && c <= 'z' {
        c - 'a' + 26
    } else if c >= '0' && c <= '9' {
        c - '0' + 52
    } else if c == '-' {
        62
    } else {
        assert(c == '_', 'invalid base64url');
        63
    };
    v.into()
}

// bits is 0, 2 or 4
fn pow2(bits: u32) -> NonZero<u32> {
    if bits == 0 {
        1
    } else if bits == 2 {
        4
    } else {
        16
    }
}

/// Reads iss, aud, sub, nonce and exp from a flat JSON object, as Google writes a letter's payload
///
/// Strict on purpose, since a login fails safely: it refuses nested objects and arrays, a claim
/// it reads that appears twice or holds an escape, and anything after the closing brace
pub fn claims(json: @ByteArray) -> Claims {
    let mut at = skip_space(json, 0);
    expect(json, ref at, '{');
    let mut iss: Option<ByteArray> = None;
    let mut aud: Option<ByteArray> = None;
    let mut sub: Option<ByteArray> = None;
    let mut nonce: Option<ByteArray> = None;
    let mut exp: Option<u64> = None;
    loop {
        at = skip_space(json, at);
        let key = string(json, ref at);
        at = skip_space(json, at);
        expect(json, ref at, ':');
        at = skip_space(json, at);
        if key == "iss" {
            set_once(ref iss, string(json, ref at));
        } else if key == "aud" {
            set_once(ref aud, string(json, ref at));
        } else if key == "sub" {
            set_once(ref sub, string(json, ref at));
        } else if key == "nonce" {
            set_once(ref nonce, string(json, ref at));
        } else if key == "exp" {
            set_once(ref exp, integer(json, ref at));
        } else {
            skip_value(json, ref at);
        }
        at = skip_space(json, at);
        let c = byte(json, at);
        at += 1;
        if c == '}' {
            break;
        }
        assert(c == ',', 'invalid letter');
    }
    assert(skip_space(json, at) == json.len(), 'invalid letter');
    Claims {
        iss: iss.expect('letter has no iss'),
        aud: aud.expect('letter has no aud'),
        sub: sub.expect('letter has no sub'),
        nonce: nonce.expect('letter has no nonce'),
        exp: exp.expect('letter has no exp'),
    }
}

// A claim that appears twice is refused, whichever value a JSON reader would keep
fn set_once<T, +Drop<T>>(ref slot: Option<T>, value: T) {
    assert(slot.is_none(), 'invalid letter');
    slot = Some(value);
}

fn byte(json: @ByteArray, at: u32) -> u8 {
    json.at(at).expect('invalid letter')
}

fn expect(json: @ByteArray, ref at: u32, c: u8) {
    assert(byte(json, at) == c, 'invalid letter');
    at += 1;
}

fn skip_space(json: @ByteArray, at: u32) -> u32 {
    let mut at = at;
    while let Some(c) = json.at(at) {
        if c != ' ' && c != '\t' && c != '\n' && c != '\r' {
            break;
        }
        at += 1;
    }
    at
}

/// A JSON string's content; an escape is refused
fn string(json: @ByteArray, ref at: u32) -> ByteArray {
    expect(json, ref at, '"');
    let mut out: ByteArray = "";
    loop {
        let c = byte(json, at);
        at += 1;
        if c == '"' {
            break;
        }
        assert(c != '\\', 'invalid letter');
        out.append_byte(c);
    }
    out
}

/// Moves past a JSON string, escapes included
fn skip_string(json: @ByteArray, ref at: u32) {
    expect(json, ref at, '"');
    loop {
        let c = byte(json, at);
        at += 1;
        if c == '"' {
            break;
        }
        if c == '\\' {
            // The escaped byte cannot end the string
            byte(json, at);
            at += 1;
        }
    }
}

fn integer(json: @ByteArray, ref at: u32) -> u64 {
    let start = at;
    let mut value: u64 = 0;
    while let Some(c) = json.at(at) {
        if c < '0' || c > '9' {
            break;
        }
        value = value * 10 + (c - '0').into();
        at += 1;
    }
    assert(at > start, 'invalid letter');
    value
}

/// Skips a string, number, true, false or null
fn skip_value(json: @ByteArray, ref at: u32) {
    let c = byte(json, at);
    if c == '"' {
        skip_string(json, ref at);
        return;
    }
    assert(c != '{' && c != '[', 'invalid letter');
    let start = at;
    while let Some(c) = json.at(at) {
        let plain = (c >= '0' && c <= '9')
            || (c >= 'a' && c <= 'z')
            || c == '-'
            || c == '+'
            || c == '.'
            || c == 'E';
        if !plain {
            break;
        }
        at += 1;
    }
    assert(at > start, 'invalid letter');
}

fn google_iss() -> ByteArray {
    "https://accounts.google.com"
}

/// Google writes its issuer with or without the scheme
pub fn is_google(iss: @ByteArray) -> bool {
    PartialEq::eq(iss, @google_iss()) || PartialEq::eq(iss, @"accounts.google.com")
}

/// Fixes the account's address: Poseidon('0th:identity', iss, aud, sub, salt), each string as a
/// serialized ByteArray, iss always with its scheme
pub fn identity(aud: @ByteArray, sub: @ByteArray, salt: felt252) -> felt252 {
    let mut data: Array<felt252> = array!['0th:identity'];
    google_iss().serialize(ref data);
    aud.serialize(ref data);
    sub.serialize(ref data);
    data.append(salt);
    poseidon_hash_span(data.span())
}

/// The nonce the browser puts in the letter. The randomness keeps Google from seeing the key
pub fn nonce(device_key: felt252, expiry: u64, randomness: felt252) -> felt252 {
    poseidon_hash_span(['0th:nonce', device_key, expiry.into(), randomness].span())
}

/// "0x" then lowercase hex digits, below the field prime
pub fn parse_hex(text: @ByteArray) -> felt252 {
    assert(text.len() > 2 && text.len() <= 66, 'invalid nonce');
    assert(text.at(0).unwrap() == '0' && text.at(1).unwrap() == 'x', 'invalid nonce');
    let mut value: u256 = 0;
    for i in 2..text.len() {
        let c = text.at(i).unwrap();
        let digit = if c >= '0' && c <= '9' {
            c - '0'
        } else {
            assert(c >= 'a' && c <= 'f', 'invalid nonce');
            c - 'a' + 10
        };
        value = value * 16 + digit.into();
    }
    value.try_into().expect('invalid nonce')
}

/// A Google key's name in the registry: Poseidon of its modulus (24 limbs of 96 bits, lowest first)
pub fn key_hash(modulus: Span<felt252>) -> felt252 {
    poseidon_hash_span(modulus)
}

#[cfg(test)]
mod tests {
    use super::{
        Claims, base64url_decode, claims, identity, is_google, key_hash, nonce, parse_hex, payload,
    };

    // The same values are pinned in packages/protocol/test/login.test.ts
    #[test]
    fn matches_the_typescript_protocol() {
        assert!(
            identity(
                @"aud", @"sub", 1
            ) == 0x69040d3478ffb76954013b5b69a3fb0351465df61439739de723317f688f434,
        );
        assert!(
            nonce(2, 3, 4) == 0x379475ef7c939ea7223ec12cd98f30d9848548fc1e500cb4deb1866c4504761
        );
        // 2^2047 + 1: limb 0 is 1, limb 21 is 2^31
        let mut modulus = array![1];
        for i in 1..24_u32 {
            modulus.append(if i == 21 {
                0x80000000
            } else {
                0
            });
        }
        assert!(
            key_hash(
                modulus.span()
            ) == 0xce4e4232bed877188e5c25034b49bf95770be1a0ed16d61e692830210a3f7b,
        );
    }

    #[test]
    fn decodes_base64url() {
        assert!(base64url_decode(@"aGk", 0) == "hi");
        assert!(base64url_decode(@"aGk_", 0) == "hi?");
        let decoded = base64url_decode(@"-_8", 0);
        assert!(decoded.len() == 2 && decoded.at(0) == Some(0xfb) && decoded.at(1) == Some(0xff));
    }

    #[test]
    #[should_panic(expected: 'invalid base64url')]
    fn refuses_bad_base64url() {
        base64url_decode(@"aG+k", 0);
    }

    #[test]
    fn reads_the_payload_after_the_dot() {
        // base64url of {"a":1}
        assert!(payload(@"aGVhZGVy.eyJhIjoxfQ") == "{\"a\":1}");
    }

    #[test]
    #[should_panic(expected: 'invalid letter')]
    fn refuses_two_dots() {
        payload(@"a.b.c");
    }

    fn json() -> ByteArray {
        "{\"iss\":\"accounts.google.com\",\"aud\":\"a\",\"sub\":\"s\",\"n\":true,\"name\":\"x\\\"y\",\"nonce\":\"0x1f\",\"exp\":17, \"z\":-1.5e3}"
    }

    #[test]
    fn reads_claims_and_skips_others() {
        assert!(
            claims(
                @json(),
            ) == Claims { iss: "accounts.google.com", aud: "a", sub: "s", nonce: "0x1f", exp: 17, },
        );
    }

    #[test]
    #[should_panic(expected: 'invalid letter')]
    fn refuses_a_repeated_claim() {
        claims(@"{\"sub\":\"a\",\"sub\":\"b\"}");
    }

    #[test]
    #[should_panic(expected: 'invalid letter')]
    fn refuses_an_escape_in_a_claim() {
        claims(@"{\"sub\":\"a\\\"b\"}");
    }

    #[test]
    #[should_panic(expected: 'invalid letter')]
    fn refuses_nested_values() {
        claims(@"{\"aud\":[\"a\"]}");
    }

    #[test]
    #[should_panic(expected: 'invalid letter')]
    fn refuses_text_after_the_object() {
        let mut text = json();
        text.append(@"x");
        claims(@text);
    }

    #[test]
    #[should_panic(expected: 'letter has no nonce')]
    fn refuses_a_missing_claim() {
        claims(@"{\"iss\":\"i\",\"aud\":\"a\",\"sub\":\"s\",\"exp\":1}");
    }

    #[test]
    fn knows_google() {
        assert!(is_google(@"https://accounts.google.com"));
        assert!(is_google(@"accounts.google.com"));
        assert!(!is_google(@"https://accounts.google.com.evil"));
    }

    #[test]
    fn parses_hex() {
        assert!(parse_hex(@"0x1f") == 31);
        assert!(parse_hex(@"0x0") == 0);
    }

    #[test]
    #[should_panic(expected: 'invalid nonce')]
    fn refuses_uppercase_hex() {
        parse_hex(@"0x1F");
    }
}
