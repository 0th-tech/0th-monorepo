// Project
use rsa::rsa::is_valid_rs256;

// Foundry
use snforge_std::fs::{FileParser, FileTrait};

#[derive(Drop, Serde)]
struct Case {
    id: u32,
    valid: bool,
    message: ByteArray,
    modulus: Span<felt252>,
    hint: Span<felt252>,
}

fn read_cases() -> Array<Case> {
    FileParser::parse_txt(@FileTrait::new("tests/data/wycheproof.txt")).unwrap()
}

fn valid_case() -> Case {
    let case = read_cases().pop_front().unwrap();
    assert!(is_valid_rs256(case.modulus, case.hint, @case.message));
    case
}

fn add_at(values: Span<felt252>, index: u32, amount: felt252) -> Span<felt252> {
    let mut changed = array![];
    for i in 0..values.len() {
        changed.append(*values[i] + if i == index {
            amount
        } else {
            0
        });
    }
    changed.span()
}

#[test]
fn test_accepts_only_the_valid_wycheproof_signatures() {
    let cases = read_cases();
    assert_eq!(cases.len(), 31);

    for case in cases {
        let accepted = is_valid_rs256(case.modulus, case.hint, @case.message);
        assert!(accepted == case.valid, "wrong answer for case {}", case.id);
    }
}

#[test]
fn test_rejects_a_forged_signature_with_the_right_result() {
    let case = valid_case();

    // Add the felt prime to the signature, so every multiplication still holds for felts
    let forged = add_at(case.hint, 0, 1);
    let forged = add_at(forged, 2, 0x800000000000011);

    assert!(!is_valid_rs256(case.modulus, forged, @case.message));
}

#[test]
fn test_rejects_a_limb_above_96_bits() {
    let case = valid_case();

    // Move one unit between two limbs of the first quotient, so its total value stays the same
    let first_quotient = 22;
    let moved = add_at(case.hint, first_quotient, 0x1000000000000000000000000);
    let moved = add_at(moved, first_quotient + 1, -1);

    assert!(!is_valid_rs256(case.modulus, moved, @case.message));
}
