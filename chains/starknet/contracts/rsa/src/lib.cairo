//! RS256 check (RSA-2048, PKCS#1 v1.5, SHA-256) in plain felt arithmetic
//!
//! The SNIP-36 prover refuses the `range_check96`, `add_mod` and `mul_mod` builtins, so this does
//! not use `core::circuit`. It reads Garaga's `rsa2048Sha256CalldataBuilder` hint: s, m, then
//! (q, r) for each of the 17 reductions of s^65537 mod n (16 squarings, one multiplication by s).
//! Each a * b = q * n + r is checked exactly over the integers, so a wrong hint fails
//!
//! A number is 24 limbs of 96 bits, lowest first; only the low 2048 bits may be set

use core::sha256::compute_sha256_byte_array;

pub const LIMBS: u32 = 24;
const REDUCTIONS: u32 = 17;
/// s, m, then (q, r) for each reduction
pub const HINT_LEN: u32 = 2 * LIMBS + REDUCTIONS * 2 * LIMBS;
const LIMB_MAX: u128 = 0xffffffffffffffffffffffff;
// Limb 21 holds bits 2016 to 2047
const TOP_LIMB: u32 = 21;
const TOP_LIMB_MAX: u128 = 0xffffffff;
const BASE: NonZero<u256> = 0x1000000000000000000000000;

/// True if signature is a valid RS256 seal of message under modulus (exponent 65537)
pub fn is_valid_rs256(modulus: Span<felt252>, hint: Span<felt252>, message: @ByteArray) -> bool {
    if hint.len() != HINT_LEN || !is_number(modulus) || !is_odd(modulus) || !gt_one(modulus) {
        return false;
    }
    let mut hint = hint;
    let s = take(ref hint);
    let m = take(ref hint);
    if !is_number(s) || !is_number(m) || !lt(s, modulus) || !lt(m, modulus) {
        return false;
    }
    if m != pkcs1_sha256(compute_sha256_byte_array(message)).span() {
        return false;
    }
    let mut x = s;
    for i in 0..REDUCTIONS {
        let q = take(ref hint);
        let r = take(ref hint);
        if !is_number(q) || !is_number(r) || !lt(r, modulus) {
            return false;
        }
        let y = if i < REDUCTIONS - 1 {
            x
        } else {
            s
        };
        if !is_reduction(x, y, q, modulus, r) {
            return false;
        }
        x = r;
    }
    x == m
}

fn take(ref hint: Span<felt252>) -> Span<felt252> {
    let number = hint.slice(0, LIMBS);
    hint = hint.slice(LIMBS, hint.len() - LIMBS);
    number
}

/// 24 limbs below 2^96, nothing above bit 2047
fn is_number(x: Span<felt252>) -> bool {
    if x.len() != LIMBS {
        return false;
    }
    for i in 0..LIMBS {
        let limb: Option<u128> = (*x[i]).try_into();
        let max = if i < TOP_LIMB {
            LIMB_MAX
        } else if i == TOP_LIMB {
            TOP_LIMB_MAX
        } else {
            0
        };
        match limb {
            Some(limb) => if limb > max {
                return false;
            },
            None => { return false; },
        }
    }
    true
}

fn limb(x: Span<felt252>, i: u32) -> u128 {
    (*x[i]).try_into().unwrap()
}

fn is_odd(x: Span<felt252>) -> bool {
    limb(x, 0) % 2 == 1
}

fn gt_one(x: Span<felt252>) -> bool {
    for i in 1..LIMBS {
        if limb(x, i) != 0 {
            return true;
        }
    }
    limb(x, 0) > 1
}

/// a < b, both well formed
fn lt(a: Span<felt252>, b: Span<felt252>) -> bool {
    let mut i = LIMBS;
    while i > 0 {
        i -= 1;
        let (x, y) = (limb(a, i), limb(b, i));
        if x != y {
            return x < y;
        }
    }
    false
}

/// a * b == q * n + r over the integers, all well formed
///
/// Each column sums at most 24 products of two 96-bit limbs, below 2^197, so it never wraps in a
/// felt. Both sides are carried into base 2^96 digit by digit; equal digits and final carries mean
/// equal integers
fn is_reduction(
    a: Span<felt252>, b: Span<felt252>, q: Span<felt252>, n: Span<felt252>, r: Span<felt252>,
) -> bool {
    let mut left_carry: u256 = 0;
    let mut right_carry: u256 = 0;
    for k in 0..(2 * LIMBS - 1) {
        let (low, high) = if k < LIMBS {
            (0, k)
        } else {
            (k - LIMBS + 1, LIMBS - 1)
        };
        let mut left: felt252 = 0;
        let mut right: felt252 = if k < LIMBS {
            *r[k]
        } else {
            0
        };
        for i in low..high + 1 {
            left += *a[i] * *b[k - i];
            right += *q[i] * *n[k - i];
        }
        let left: u256 = left.into() + left_carry;
        let right: u256 = right.into() + right_carry;
        let (left_next, left_digit) = DivRem::div_rem(left, BASE);
        let (right_next, right_digit) = DivRem::div_rem(right, BASE);
        if left_digit != right_digit {
            return false;
        }
        left_carry = left_next;
        right_carry = right_next;
    }
    left_carry == right_carry
}

/// The PKCS#1 v1.5 encoding of a SHA-256 digest, as a number:
/// 00 01 FF..FF (202 bytes) 00 DigestInfo (19 bytes) digest (32 bytes)
fn pkcs1_sha256(digest: [u32; 8]) -> Array<felt252> {
    let mut bytes: Array<u8> = array![0x00, 0x01];
    for _ in 0..202_u32 {
        bytes.append(0xff);
    }
    bytes.append(0x00);
    bytes
        .append_span(
            [
                0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02,
                0x01, 0x05, 0x00, 0x04, 0x20,
            ]
                .span(),
        );
    for word in digest.span() {
        let (rest, b3) = DivRem::div_rem(*word, 256);
        let (rest, b2) = DivRem::div_rem(rest, 256);
        let (b0, b1) = DivRem::div_rem(rest, 256);
        for byte in [b0, b1, b2, b3].span() {
            bytes.append((*byte).try_into().unwrap());
        }
    }
    // 256 bytes, big endian, into 12-byte limbs from the lowest
    let mut limbs: Array<felt252> = array![];
    let mut limb: felt252 = 0;
    let mut scale: felt252 = 1;
    let mut i = bytes.len();
    while i > 0 {
        i -= 1;
        limb += (*bytes[i]).into() * scale;
        scale *= 256;
        if scale == 0x1000000000000000000000000 {
            limbs.append(limb);
            limb = 0;
            scale = 1;
        }
    }
    limbs.append(limb);
    while limbs.len() < LIMBS {
        limbs.append(0);
    }
    limbs
}

#[cfg(test)]
mod tests {
    use super::{LIMBS, is_reduction, pkcs1_sha256};

    fn number(low: felt252) -> Array<felt252> {
        let mut x = array![low];
        for _ in 1..LIMBS {
            x.append(0);
        }
        x
    }

    #[test]
    fn reduction_of_small_numbers() {
        // 7 * 9 = 3 * 20 + 3
        let (a, b, q, n, r) = (number(7), number(9), number(3), number(20), number(3));
        assert!(is_reduction(a.span(), b.span(), q.span(), n.span(), r.span()));
        let wrong = number(4);
        assert!(!is_reduction(a.span(), b.span(), q.span(), n.span(), wrong.span()));
    }

    #[test]
    fn reduction_carries_across_limbs() {
        // (2^96 - 1)^2 = (2^96 - 2) * 2^96 + 1, with n = 1 and r = 0
        let a = number(0xffffffffffffffffffffffff);
        let mut q = array![1, 0xfffffffffffffffffffffffe];
        for _ in 2..LIMBS {
            q.append(0);
        }
        assert!(is_reduction(a.span(), a.span(), q.span(), number(1).span(), number(0).span()));
        assert!(!is_reduction(a.span(), a.span(), q.span(), number(1).span(), number(1).span()));
    }

    /// The limbs of Garaga's PKCS#1 constants (`signatures/rsa.cairo`) for an all-zero digest
    #[test]
    fn pkcs1_matches_garaga() {
        let limbs = pkcs1_sha256([0, 0, 0, 0, 0, 0, 0, 0]);
        assert!(limbs.len() == LIMBS);
        assert!(*limbs[0] == 0 && *limbs[1] == 0);
        assert!(*limbs[2] == 0x05000420 * 0x10000000000000000);
        assert!(*limbs[3] == 0x0d0609608648016503040201);
        assert!(*limbs[4] == 0xffffffffffffffff00303130);
        for i in 5..21_u32 {
            assert!(*limbs[i] == 0xffffffffffffffffffffffff);
        }
        assert!(*limbs[21] == 0x0001ffff);
        assert!(*limbs[22] == 0 && *limbs[23] == 0);
    }
}
