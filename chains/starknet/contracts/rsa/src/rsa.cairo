// Core
use core::circuit::u96;
use core::felt252_div;
use core::sha256::compute_sha256_byte_array;

// A 2048-bit number is 22 limbs of 96 bits, lowest first, so the top limb has only 32 bits
const LIMBS: u32 = 22;
const LIMB_BASE: NonZero<felt252> = 0x1000000000000000000000000;
const CARRY_LIMIT: felt252 = 0x80000000000000000000000000000000;

// The exponent 65537 is 16 squarings, then one multiplication by the signature
const SQUARINGS: u32 = 16;
const HINT_LEN: u32 = LIMBS + (SQUARINGS + 1) * 2 * LIMBS;

// The key length is not checked here, so the caller must trust only keys of 2048 bits
// The hint is the signature, then the quotient and remainder of each multiplication
// The prover refuses the builtins that core::circuit runs on, so this uses only felt arithmetic
pub fn is_valid_rs256(
    modulus: Span<felt252>, mut hint: Span<felt252>, message: @ByteArray,
) -> bool {
    if hint.len() != HINT_LEN || !is_number(modulus) {
        return false;
    }
    let Some(signature) = take_number(ref hint) else {
        return false;
    };
    if !is_less(signature, modulus) {
        return false;
    }

    let mut power = signature;
    for i in 0..SQUARINGS + 1 {
        let factor = if i < SQUARINGS {
            power
        } else {
            signature
        };
        let Some(quotient) = take_number(ref hint) else {
            return false;
        };
        let Some(remainder) = take_number(ref hint) else {
            return false;
        };
        // Without the first check, a weak key could match a padded hash larger than itself
        if !is_less(remainder, modulus)
            || !is_division(power, factor, modulus, quotient, remainder) {
            return false;
        }
        power = remainder;
    }
    power == padded_hash(message)
}

fn take_number(ref hint: Span<felt252>) -> Option<Span<felt252>> {
    let number = hint.slice(0, LIMBS);
    hint = hint.slice(LIMBS, hint.len() - LIMBS);
    if is_number(number) {
        Some(number)
    } else {
        None
    }
}

fn is_number(mut limbs: Span<felt252>) -> bool {
    if limbs.len() != LIMBS {
        return false;
    }
    let top_limb: Option<u32> = (*limbs.pop_back().unwrap()).try_into();
    if top_limb.is_none() {
        return false;
    }
    for limb in limbs {
        let limb: Option<u96> = (*limb).try_into();
        if limb.is_none() {
            return false;
        }
    }
    true
}

// Both must have passed is_number
fn is_less(mut a: Span<felt252>, mut b: Span<felt252>) -> bool {
    while let (Some(a_limb), Some(b_limb)) = (a.pop_back(), b.pop_back()) {
        if a_limb != b_limb {
            let (a_limb, b_limb): (u256, u256) = ((*a_limb).into(), (*b_limb).into());
            return a_limb < b_limb;
        }
    }
    false
}

// Checks a * b = quotient * modulus + remainder, on numbers that passed is_number
// Each column with its carry must be a multiple of 2^96, else the next carry is out of range
// A column is under 2^198 and a carry under 2^127, so no felt wraps and the check is exact
fn is_division(
    a: Span<felt252>,
    b: Span<felt252>,
    modulus: Span<felt252>,
    quotient: Span<felt252>,
    remainder: Span<felt252>,
) -> bool {
    let mut carry: felt252 = 0;
    for column in 0..2 * LIMBS - 1 {
        let (first, len) = if column < LIMBS {
            (0, column + 1)
        } else {
            (column - LIMBS + 1, 2 * LIMBS - 1 - column)
        };
        let mut b = b.slice(first, len);
        let mut quotient = quotient.slice(first, len);
        let mut modulus = modulus.slice(first, len);
        let mut sum = if column < LIMBS {
            carry - *remainder[column]
        } else {
            carry
        };
        for a_limb in a.slice(first, len) {
            sum += *a_limb * *b.pop_back().unwrap()
                - *quotient.pop_front().unwrap() * *modulus.pop_back().unwrap();
        }
        carry = felt252_div(sum, LIMB_BASE);
        let shifted_carry: Option<u128> = (carry + CARRY_LIMIT).try_into();
        if shifted_carry.is_none() {
            return false;
        }
    }
    carry == 0
}

// The padding is 00 01, 202 bytes ff, 00, then the 19 bytes that name SHA-256
fn padded_hash(message: @ByteArray) -> Span<felt252> {
    let [h0, h1, h2, h3, h4, h5, h6, h7] = compute_sha256_byte_array(message);
    let mut limbs = array![
        join(h5, h6, h7), join(h2, h3, h4), join(0x05000420, h0, h1), 0x0d0609608648016503040201,
        0xffffffffffffffff00303130,
    ];
    for _ in 0..16_u32 {
        limbs.append(0xffffffffffffffffffffffff);
    }
    limbs.append(0x0001ffff);
    limbs.span()
}

fn join(high: u32, middle: u32, low: u32) -> felt252 {
    high.into() * 0x10000000000000000 + middle.into() * 0x100000000 + low.into()
}
