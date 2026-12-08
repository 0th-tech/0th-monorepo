//! Runs every case of tests/data/vectors.txt, written by tests/vectors.ts (`make test`)
use rsa::is_valid_rs256;
use snforge_std::fs::{FileTrait, read_txt};

/// Checks the cases of one source; returns how many it ran
fn run(source: felt252) -> u32 {
    let mut felts = read_txt(@FileTrait::new("tests/data/vectors.txt")).span();
    let mut count = 0;
    while !felts.is_empty() {
        let case_source = *felts.pop_front().unwrap();
        let id = *felts.pop_front().unwrap();
        let expected = *felts.pop_front().unwrap() == 1;
        let message: ByteArray = Serde::deserialize(ref felts).unwrap();
        let modulus: Span<felt252> = Serde::deserialize(ref felts).unwrap();
        let hint: Span<felt252> = Serde::deserialize(ref felts).unwrap();
        if case_source != source {
            continue;
        }
        let valid = is_valid_rs256(modulus, hint, @message);
        if valid != expected {
            panic!("case {} expected {} got {}", id, expected, valid);
        }
        count += 1;
    }
    count
}

#[test]
fn wycheproof() {
    assert_eq!(run('wycheproof'), 257);
}

#[test]
fn random_keys_and_messages() {
    assert_eq!(run('random'), 24);
}
