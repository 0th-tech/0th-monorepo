use login_checker::login_checker::{ILoginCheckerDispatcher, ILoginCheckerDispatcherTrait};
use registry::registry::{IKeyRegistryDispatcher, IKeyRegistryDispatcherTrait};
use snforge_std::fs::{FileTrait, read_txt};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, MessageToL1, MessageToL1SpyAssertionsTrait, declare,
    spy_messages_to_l1, start_cheat_block_timestamp_global, start_cheat_caller_address,
};
use starknet::{ContractAddress, SyscallResultTrait};

const ADMIN: ContractAddress = 'admin'.try_into().unwrap();
// Before the test letter's exp (2000000000)
const NOW: u64 = 1900000000;
// 2^96
const BASE: felt252 = 0x1000000000000000000000000;

/// A login made by packages/protocol/test/make-letter.ts, sealed by a test key: the checker's
/// arguments, then what TypeScript says the identity, key hash and exp are
#[derive(Drop, Clone)]
struct Login {
    signed: ByteArray,
    modulus: Array<felt252>,
    hint: Array<felt252>,
    salt: felt252,
    device_key: felt252,
    expiry: u64,
    randomness: felt252,
    identity: felt252,
    key_hash: felt252,
    exp: u64,
}

fn login() -> Login {
    let mut felts = read_txt(@FileTrait::new("tests/data/letter.txt")).span();
    let signed = Serde::deserialize(ref felts).unwrap();
    let modulus: Span<felt252> = Serde::deserialize(ref felts).unwrap();
    let hint: Span<felt252> = Serde::deserialize(ref felts).unwrap();
    let [salt, device_key, expiry, randomness, identity, key_hash, exp] = (*felts
        .multi_pop_front::<7>()
        .unwrap())
        .unbox();
    assert!(felts.is_empty());
    Login {
        signed,
        modulus: modulus.into(),
        hint: hint.into(),
        salt,
        device_key,
        expiry: expiry.try_into().unwrap(),
        randomness,
        identity,
        key_hash,
        exp: exp.try_into().unwrap(),
    }
}

/// A checker whose registry holds the test key
fn deploy() -> (ILoginCheckerDispatcher, IKeyRegistryDispatcher) {
    start_cheat_block_timestamp_global(NOW);
    let (registry, _) = declare("Registry")
        .unwrap_syscall()
        .contract_class()
        .deploy(@array![ADMIN.into()])
        .unwrap_syscall();
    let registry = IKeyRegistryDispatcher { contract_address: registry };
    start_cheat_caller_address(registry.contract_address, ADMIN);
    registry.renew_key(login().key_hash);
    let (checker, _) = declare("LoginChecker")
        .unwrap_syscall()
        .contract_class()
        .deploy(@array![registry.contract_address.into()])
        .unwrap_syscall();
    (ILoginCheckerDispatcher { contract_address: checker }, registry)
}

fn check(checker: ILoginCheckerDispatcher, login: Login) {
    checker
        .check(
            login.signed,
            login.modulus.span(),
            login.hint.span(),
            login.salt,
            login.device_key,
            login.expiry,
            login.randomness,
        );
}

/// numbers with one limb changed
fn with(numbers: @Array<felt252>, at: u32, value: felt252) -> Array<felt252> {
    let mut out = array![];
    for i in 0..numbers.len() {
        out.append(if i == at {
            value
        } else {
            *numbers[i]
        });
    }
    out
}

#[test]
fn a_valid_letter_sends_the_typescript_identity() {
    let (checker, _) = deploy();
    let login = login();
    let mut spy = spy_messages_to_l1();

    check(checker, login.clone());

    spy
        .assert_sent(
            @array![
                (
                    checker.contract_address,
                    MessageToL1 {
                        to_address: 0.try_into().unwrap(),
                        payload: array![login.identity, login.device_key, login.expiry.into()],
                    },
                ),
            ],
        );
}

#[test]
#[should_panic(expected: ('letter expired', 'ENTRYPOINT_FAILED'))]
fn refuses_an_expired_letter() {
    let (checker, _) = deploy();
    start_cheat_block_timestamp_global(login().exp);
    check(checker, login());
}

#[test]
#[should_panic(expected: ('letter names another key', 'ENTRYPOINT_FAILED'))]
fn refuses_another_device_key() {
    let (checker, _) = deploy();
    let mut login = login();
    login.device_key += 1;
    check(checker, login);
}

#[test]
#[should_panic(expected: ('letter names another key', 'ENTRYPOINT_FAILED'))]
fn refuses_another_expiry() {
    let (checker, _) = deploy();
    let mut login = login();
    login.expiry = 1;
    check(checker, login);
}

#[test]
#[should_panic(expected: ('unknown Google key', 'ENTRYPOINT_FAILED'))]
fn refuses_a_key_the_registry_removed() {
    let (checker, registry) = deploy();
    registry.remove_key(login().key_hash);
    check(checker, login());
}

#[test]
#[should_panic(expected: ('invalid seal', 'ENTRYPOINT_FAILED'))]
fn refuses_a_changed_header() {
    let (checker, _) = deploy();
    let mut login = login();
    // The header is not parsed, so only the seal can catch this
    let mut signed: ByteArray = "X";
    for i in 1..login.signed.len() {
        signed.append_byte(login.signed.at(i).unwrap());
    }
    login.signed = signed;
    check(checker, login);
}

#[test]
#[should_panic(expected: ('invalid seal', 'ENTRYPOINT_FAILED'))]
fn refuses_a_changed_signature() {
    let (checker, _) = deploy();
    let mut login = login();
    login.hint = with(@login.hint, 0, *login.hint[0] + 1);
    check(checker, login);
}

#[test]
#[should_panic(expected: ('invalid seal', 'ENTRYPOINT_FAILED'))]
fn refuses_a_wrong_reduction() {
    let (checker, _) = deploy();
    let mut login = login();
    // The fourth reduction's remainder, limb 5
    let at = 48 + 48 * 3 + 24 + 5;
    login.hint = with(@login.hint, at, *login.hint[at] + 1);
    check(checker, login);
}

#[test]
#[should_panic(expected: ('invalid seal', 'ENTRYPOINT_FAILED'))]
fn refuses_a_limb_above_96_bits() {
    let (checker, _) = deploy();
    let mut login = login();
    // The same quotient value, written with a limb of 2^96 or more, which is refused
    let at = 48 + 48 * 2 + 3;
    let hint = with(@login.hint, at, *login.hint[at] + BASE);
    login.hint = with(@hint, at + 1, *hint[at + 1] - 1);
    check(checker, login);
}

#[test]
#[should_panic(expected: ('invalid seal', 'ENTRYPOINT_FAILED'))]
fn refuses_a_short_hint() {
    let (checker, _) = deploy();
    let mut login = login();
    let mut hint = login.hint.span();
    let _ = hint.pop_back();
    login.hint = hint.into();
    check(checker, login);
}
