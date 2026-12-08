use registry::registry::{
    IKeyRegistryDispatcher, IKeyRegistryDispatcherTrait, KEY_VALIDITY, Registry,
};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, EventSpyAssertionsTrait, declare, spy_events,
    start_cheat_block_timestamp, start_cheat_caller_address,
};
use starknet::{ContractAddress, SyscallResultTrait};

const ADMIN: ContractAddress = 'admin'.try_into().unwrap();
const USER: ContractAddress = 'user'.try_into().unwrap();
const NOW: u64 = 1760000000;

fn deploy_registry() -> IKeyRegistryDispatcher {
    let contract = declare("Registry").unwrap_syscall().contract_class();
    let mut calldata = array![];
    Serde::serialize(@ADMIN, ref calldata);
    let (contract_address, _) = contract.deploy(@calldata).unwrap_syscall();
    IKeyRegistryDispatcher { contract_address }
}

#[test]
fn test_renew_and_remove_key() {
    let registry = deploy_registry();
    start_cheat_block_timestamp(registry.contract_address, NOW);
    start_cheat_caller_address(registry.contract_address, ADMIN);

    registry.renew_key(12);

    assert!(registry.is_key(12));
    assert!(!registry.is_key(13));

    registry.remove_key(12);

    assert!(!registry.is_key(12));
}

#[test]
fn test_renew_and_remove_emit_events() {
    let registry = deploy_registry();
    let mut spy = spy_events();
    start_cheat_block_timestamp(registry.contract_address, NOW);
    start_cheat_caller_address(registry.contract_address, ADMIN);

    registry.renew_key(12);
    registry.remove_key(12);

    spy
        .assert_emitted(
            @array![
                (
                    registry.contract_address,
                    Registry::Event::KeyRenewed(
                        Registry::KeyRenewed { key_hash: 12, valid_until: NOW + KEY_VALIDITY },
                    ),
                ),
                (
                    registry.contract_address,
                    Registry::Event::KeyRemoved(Registry::KeyRemoved { key_hash: 12 }),
                ),
            ],
        );
}

#[test]
fn test_key_goes_stale_unrenewed() {
    let registry = deploy_registry();
    start_cheat_block_timestamp(registry.contract_address, NOW);
    start_cheat_caller_address(registry.contract_address, ADMIN);

    registry.renew_key(12);

    // The key is still valid one second before KEY_VALIDITY
    start_cheat_block_timestamp(registry.contract_address, NOW + KEY_VALIDITY - 1);
    assert!(registry.is_key(12));

    // The key is no longer valid at KEY_VALIDITY
    start_cheat_block_timestamp(registry.contract_address, NOW + KEY_VALIDITY);
    assert!(!registry.is_key(12));
}

#[test]
fn test_renewal_extends_a_live_key() {
    let registry = deploy_registry();
    start_cheat_block_timestamp(registry.contract_address, NOW);
    start_cheat_caller_address(registry.contract_address, ADMIN);
    registry.renew_key(12);

    // The key is renewed one day before it would go stale
    let later = NOW + KEY_VALIDITY - 24 * 3600;
    start_cheat_block_timestamp(registry.contract_address, later);
    registry.renew_key(12);

    // The key counts its 30 days from the second renewal, not the first
    start_cheat_block_timestamp(registry.contract_address, NOW + KEY_VALIDITY);
    assert!(registry.is_key(12));
    start_cheat_block_timestamp(registry.contract_address, later + KEY_VALIDITY);
    assert!(!registry.is_key(12));
}

#[test]
fn test_unknown_key_is_not_live_at_any_time() {
    let registry = deploy_registry();

    // A key never renewed reads 0, and 0 + KEY_VALIDITY is still ahead of a young chain's clock
    start_cheat_block_timestamp(registry.contract_address, 0);
    assert!(!registry.is_key(12));
    start_cheat_block_timestamp(registry.contract_address, KEY_VALIDITY - 1);
    assert!(!registry.is_key(12));
}

#[test]
#[should_panic(expected: ('Caller is missing role', 'ENTRYPOINT_FAILED'))]
fn test_renew_key_not_admin() {
    let registry = deploy_registry();
    start_cheat_caller_address(registry.contract_address, USER);

    registry.renew_key(12); // (must panic)
}

#[test]
#[should_panic(expected: ('Caller is missing role', 'ENTRYPOINT_FAILED'))]
fn test_remove_key_not_admin() {
    let registry = deploy_registry();
    start_cheat_caller_address(registry.contract_address, USER);

    registry.remove_key(12); // (must panic)
}
