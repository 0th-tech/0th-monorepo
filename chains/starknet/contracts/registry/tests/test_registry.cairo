// Project
use registry::registry::{
    IKeyRegistryDispatcher, IKeyRegistryDispatcherTrait, KEY_VALIDITY, Registry,
};

// Foundry
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, EventSpyAssertionsTrait, declare, spy_events,
    start_cheat_block_timestamp, start_cheat_caller_address,
};

// Starknet
use starknet::{ContractAddress, SyscallResultTrait};

// Test values only
const ADMIN: ContractAddress = 'admin'.try_into().unwrap();
const USER: ContractAddress = 'user'.try_into().unwrap();
const KEY_HASH: felt252 = 0x12;
const OTHER_KEY_HASH: felt252 = 0x13;
const NOW: u64 = 1760000000;
const DAY: u64 = 24 * 3600;

fn deploy_registry() -> IKeyRegistryDispatcher {
    let contract = declare("Registry").unwrap_syscall().contract_class();
    let mut calldata = array![];
    Serde::serialize(@ADMIN, ref calldata);
    let (contract_address, _) = contract.deploy(@calldata).unwrap_syscall();
    start_cheat_block_timestamp(contract_address, NOW);
    start_cheat_caller_address(contract_address, ADMIN);
    IKeyRegistryDispatcher { contract_address }
}

#[test]
fn test_renew_and_remove_key() {
    let registry = deploy_registry();

    // Renew the key
    registry.renew_key(KEY_HASH);

    // Verify only that key is live
    assert!(registry.is_key(KEY_HASH));
    assert!(!registry.is_key(OTHER_KEY_HASH));

    // Remove the key
    registry.remove_key(KEY_HASH);

    // Verify the key is no longer valid
    assert!(!registry.is_key(KEY_HASH));
}

#[test]
fn test_renew_and_remove_emit_events() {
    let registry = deploy_registry();
    let mut spy = spy_events();

    // Renew then remove the key
    registry.renew_key(KEY_HASH);
    registry.remove_key(KEY_HASH);

    // Verify both events were emitted
    let renewed = Registry::Event::KeyRenewed(
        Registry::KeyRenewed { key_hash: KEY_HASH, valid_until: NOW + KEY_VALIDITY },
    );
    let removed = Registry::Event::KeyRemoved(Registry::KeyRemoved { key_hash: KEY_HASH });
    spy
        .assert_emitted(
            @array![(registry.contract_address, renewed), (registry.contract_address, removed)],
        );
}

#[test]
fn test_key_expires_without_renewal() {
    let registry = deploy_registry();

    // Renew the key once
    registry.renew_key(KEY_HASH);

    // Verify the key is live one second before its expiry
    start_cheat_block_timestamp(registry.contract_address, NOW + KEY_VALIDITY - 1);
    assert!(registry.is_key(KEY_HASH));

    // Verify the key has expired
    start_cheat_block_timestamp(registry.contract_address, NOW + KEY_VALIDITY);
    assert!(!registry.is_key(KEY_HASH));
}

#[test]
fn test_renewal_extends_a_live_key() {
    let registry = deploy_registry();
    registry.renew_key(KEY_HASH);

    // Renew again one day before the key expires
    let later = NOW + KEY_VALIDITY - DAY;
    start_cheat_block_timestamp(registry.contract_address, later);
    registry.renew_key(KEY_HASH);

    // Verify the key is still live at the first expiry
    start_cheat_block_timestamp(registry.contract_address, NOW + KEY_VALIDITY);
    assert!(registry.is_key(KEY_HASH));

    // Verify the key expires 30 days after the second renewal
    start_cheat_block_timestamp(registry.contract_address, later + KEY_VALIDITY);
    assert!(!registry.is_key(KEY_HASH));
}

#[test]
fn test_unknown_key_is_not_live() {
    let registry = deploy_registry();

    // An unknown key reads an expiry of 0, so it must not be live even at timestamp 0
    start_cheat_block_timestamp(registry.contract_address, 0);
    assert!(!registry.is_key(KEY_HASH));
}

#[test]
#[should_panic(expected: ('Caller is missing role', 'ENTRYPOINT_FAILED'))]
fn test_renew_key_not_admin() {
    let registry = deploy_registry();

    // Renew the key as a user (should panic)
    start_cheat_caller_address(registry.contract_address, USER);
    registry.renew_key(KEY_HASH);
}

#[test]
#[should_panic(expected: ('Caller is missing role', 'ENTRYPOINT_FAILED'))]
fn test_remove_key_not_admin() {
    let registry = deploy_registry();

    // Remove the key as a user (should panic)
    start_cheat_caller_address(registry.contract_address, USER);
    registry.remove_key(KEY_HASH);
}
