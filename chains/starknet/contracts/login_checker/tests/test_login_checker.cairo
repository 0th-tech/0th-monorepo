// Core
use core::poseidon::poseidon_hash_span;

// Project
use login_checker::login_checker::{
    ADD_SESSION_KEY, ILoginCheckerDispatcher, ILoginCheckerDispatcherTrait,
};

// Foundry
use snforge_std::signature::stark_curve::{StarkCurveKeyPairImpl, StarkCurveSignerImpl};
use snforge_std::signature::{KeyPairTrait, SignerTrait};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, MessageToL1, MessageToL1SpyAssertionsTrait,
    MessageToL1SpyTrait, declare, spy_messages_to_l1,
};

// Starknet
use starknet::SyscallResultTrait;

const PROVIDER_SECRET: felt252 = 0x1;
const OTHER_SECRET: felt252 = 0x2;
const KEY_HASH: felt252 = 'key hash';
const VALID_UNTIL: u64 = 1760003600;

fn deploy_checker() -> ILoginCheckerDispatcher {
    let checker = declare("LoginChecker").unwrap_syscall().contract_class();
    let (address, _) = checker.deploy(@array![]).unwrap_syscall();
    ILoginCheckerDispatcher { contract_address: address }
}

fn identity() -> felt252 {
    KeyPairTrait::<felt252, felt252>::from_secret_key(PROVIDER_SECRET).public_key
}

// Fakes a provider login: the user's key approves key_hash until valid_until
fn sign_login(signer_secret: felt252, key_hash: felt252, valid_until: u64) -> Span<felt252> {
    let signer = KeyPairTrait::<felt252, felt252>::from_secret_key(signer_secret);
    let message = poseidon_hash_span([ADD_SESSION_KEY, key_hash, valid_until.into()].span());
    let (r, s) = signer.sign(message).unwrap();
    [identity(), r, s].span()
}

#[test]
fn test_stub_login_sends_one_login_note() {
    let checker = deploy_checker();
    let mut spy = spy_messages_to_l1();

    // Log in with a signature by the provider user
    checker.stub_login(KEY_HASH, VALID_UNTIL, sign_login(PROVIDER_SECRET, KEY_HASH, VALID_UNTIL));

    // Verify the checker sent exactly the login note
    let note = MessageToL1 {
        to_address: 0.try_into().unwrap(),
        payload: array![identity(), ADD_SESSION_KEY, KEY_HASH, VALID_UNTIL.into()],
    };
    spy.assert_sent(@array![(checker.contract_address, note)]);
    assert_eq!(spy.get_messages().messages.len(), 1);
}

#[test]
#[should_panic(expected: 'invalid login')]
fn test_stub_login_rejects_another_signer() {
    let checker = deploy_checker();

    // Signature names the provider user, but another key signed it (should panic)
    checker.stub_login(KEY_HASH, VALID_UNTIL, sign_login(OTHER_SECRET, KEY_HASH, VALID_UNTIL));
}

#[test]
#[should_panic(expected: 'invalid login')]
fn test_stub_login_rejects_another_key_hash() {
    let checker = deploy_checker();

    // The provider user approved another key (should panic)
    checker
        .stub_login(KEY_HASH, VALID_UNTIL, sign_login(PROVIDER_SECRET, 'other key', VALID_UNTIL));
}

#[test]
#[should_panic(expected: 'invalid login')]
fn test_stub_login_rejects_another_expiry() {
    let checker = deploy_checker();

    // The provider user approved the key for one second less (should panic)
    checker
        .stub_login(KEY_HASH, VALID_UNTIL, sign_login(PROVIDER_SECRET, KEY_HASH, VALID_UNTIL - 1));
}
