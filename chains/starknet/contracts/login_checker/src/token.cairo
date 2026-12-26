// Core
use core::poseidon::poseidon_hash_span;

const INVALID_TOKEN: felt252 = 'invalid token';

#[derive(Drop)]
pub struct Claims {
    pub issuer: ByteArray,
    pub client_id: ByteArray,
    pub user_id: ByteArray,
    pub nonce: ByteArray,
    pub expiry: u64,
}

// Each text is hashed with its length, so no character can move from one field to the next
pub fn identity(claims: @Claims, salt: felt252) -> felt252 {
    let mut fields = array!['0th identity'];
    claims.issuer.serialize(ref fields);
    claims.client_id.serialize(ref fields);
    claims.user_id.serialize(ref fields);
    fields.append(salt);
    poseidon_hash_span(fields.span())
}

// The issuer is included, so the key of one provider cannot sign for another
pub fn provider_key_hash(issuer: @ByteArray, modulus: Span<felt252>) -> felt252 {
    let mut fields = array![];
    issuer.serialize(ref fields);
    fields.append_span(modulus);
    poseidon_hash_span(fields.span())
}

// Takes the header, a dot, then the payload. The caller checks the signature of the whole
pub fn decode_payload(signed: @ByteArray) -> Span<u8> {
    let mut characters = signed.clone().into_iter();
    while characters.next().expect(INVALID_TOKEN) != '.' {}

    // Each character holds 6 bits, so the first of every 4 characters completes no byte
    let mut bytes = array![];
    let mut bits: u16 = 0;
    let mut divisor: u16 = 64;
    for character in characters {
        bits = bits * 64 + base64url_value(character).into();
        if divisor < 64 {
            let (byte, rest) = DivRem::div_rem(bits, divisor.try_into().unwrap());
            bytes.append(byte.try_into().unwrap());
            bits = rest;
        }
        divisor = if divisor == 1 {
            64
        } else {
            divisor / 4
        };
    }
    bytes.span()
}

fn base64url_value(character: u8) -> u8 {
    if character >= 'a' && character <= 'z' {
        character - 'a' + 26
    } else if character >= 'A' && character <= 'Z' {
        character - 'A'
    } else if character >= '0' && character <= '9' {
        character - '0' + 52
    } else if character == '-' {
        62
    } else {
        assert(character == '_', INVALID_TOKEN);
        63
    }
}

// Refuses valid JSON that could be read in two ways, such as a repeated claim
pub fn read_claims(mut json: Span<u8>) -> Claims {
    let mut issuer = None;
    let mut client_id = None;
    let mut user_id = None;
    let mut nonce = None;
    let mut expiry = None;

    let mut separator = next(ref json);
    assert(separator == '{', INVALID_TOKEN);
    while separator != '}' {
        let name = read_text(ref json);
        assert(next(ref json) == ':', INVALID_TOKEN);
        if name == "iss" {
            set_once(ref issuer, read_text(ref json));
        } else if name == "aud" {
            set_once(ref client_id, read_text(ref json));
        } else if name == "sub" {
            set_once(ref user_id, read_text(ref json));
        } else if name == "nonce" {
            set_once(ref nonce, read_text(ref json));
        } else if name == "exp" {
            set_once(ref expiry, read_number(ref json));
        } else {
            skip_value(ref json);
        }
        separator = next(ref json);
        assert(separator == ',' || separator == '}', INVALID_TOKEN);
    }
    assert(json.is_empty(), INVALID_TOKEN);

    Claims {
        issuer: without_https(issuer.expect(INVALID_TOKEN)),
        client_id: client_id.expect(INVALID_TOKEN),
        user_id: user_id.expect(INVALID_TOKEN),
        nonce: nonce.expect(INVALID_TOKEN),
        expiry: expiry.expect(INVALID_TOKEN),
    }
}

// A provider may write its issuer with or without https, and both must give the same account
fn without_https(issuer: ByteArray) -> ByteArray {
    let mut rest = issuer.clone().into_iter();
    let scheme: ByteArray = "https://";
    for character in scheme {
        if rest.next() != Some(character) {
            return issuer;
        }
    }
    rest.collect()
}

fn set_once<T, +Drop<T>>(ref claim: Option<T>, value: T) {
    assert(claim.is_none(), INVALID_TOKEN);
    claim = Some(value);
}

fn next(ref json: Span<u8>) -> u8 {
    *json.pop_front().expect(INVALID_TOKEN)
}

fn read_text(ref json: Span<u8>) -> ByteArray {
    assert(next(ref json) == '"', INVALID_TOKEN);
    let mut text = "";
    let mut character = next(ref json);
    while character != '"' {
        assert(character != '\\', INVALID_TOKEN);
        text.append_byte(character);
        character = next(ref json);
    }
    text
}

fn read_number(ref json: Span<u8>) -> u64 {
    let mut number = 0;
    while let Some(digit) = json.get(0) {
        let digit = *digit.unbox();
        if digit < '0' || digit > '9' {
            break;
        }
        number = number * 10 + (digit - '0').into();
        next(ref json);
    }
    number
}

fn skip_value(ref json: Span<u8>) {
    let first = next(ref json);
    assert(first != '{' && first != '[', INVALID_TOKEN);
    if first == '"' {
        loop {
            let character = next(ref json);
            if character == '"' {
                break;
            }
            // The character after a backslash never ends the text
            if character == '\\' {
                next(ref json);
            }
        }
    } else {
        while let Some(character) = json.get(0) {
            let character = *character.unbox();
            if character == ',' || character == '}' {
                break;
            }
            next(ref json);
        }
    }
}
