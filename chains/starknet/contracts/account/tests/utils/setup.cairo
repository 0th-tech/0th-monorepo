// Project
use account::account::IAccountDispatcher;

// OpenZeppelin
use openzeppelin_interfaces::accounts::{ISRC6Dispatcher, ISRC6DispatcherTrait};

// Registry
use registry::registry::{IKeyRegistryDispatcher, IKeyRegistryDispatcherTrait};

// Snforge
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, declare, start_cheat_block_timestamp_global,
    start_cheat_caller_address, stop_cheat_caller_address,
};

// Starknet
use starknet::SyscallResultTrait;

// Tests
use crate::utils::helpers::{
    EXPIRY, IDENTITY_INPUT, KEY_HASH_INPUT, REGISTRY, REGISTRY_ADMIN, TX_HASH, cheat_tx,
    deploy_contract, fixture_inputs, login_signature, mock_proof, session_signature,
};

pub fn setup(verifier: ByteArray, identity_hash: u256) -> IAccountDispatcher {
    // The clock starts one day before the fixture expires
    start_cheat_block_timestamp_global(EXPIRY - 24 * 3600);

    let mut calldata = array![];
    Serde::serialize(@REGISTRY_ADMIN, ref calldata);
    declare("Registry")
        .unwrap_syscall()
        .contract_class()
        .deploy_at(@calldata, REGISTRY)
        .unwrap_syscall();
    start_cheat_caller_address(REGISTRY, REGISTRY_ADMIN);
    key_registry().renew_key(fixture_key_hash());
    stop_cheat_caller_address(REGISTRY);

    let verifier_class = *declare(verifier).unwrap_syscall().contract_class().class_hash;

    let mut calldata = array![];
    Serde::serialize(@verifier_class, ref calldata);
    Serde::serialize(@REGISTRY, ref calldata);
    Serde::serialize(@identity_hash, ref calldata);
    IAccountDispatcher { contract_address: deploy_contract("Account", calldata) }
}

/// Deploys an account with the fixture's session confirmed, ready to sign with it
pub fn setup_session() -> IAccountDispatcher {
    let account = setup("MockVerifier", fixture_identity());
    let proof = mock_proof(fixture_inputs().span());
    cheat_tx(account.contract_address, login_signature(TX_HASH, proof.span()).span());
    src6(account).__validate__(array![]);
    src6(account).__execute__(array![]);

    cheat_tx(account.contract_address, session_signature(TX_HASH).span());
    account
}

/// The registry every account in these tests asks, holding the fixture's key
pub fn key_registry() -> IKeyRegistryDispatcher {
    IKeyRegistryDispatcher { contract_address: REGISTRY }
}

pub fn fixture_key_hash() -> u256 {
    *fixture_inputs()[KEY_HASH_INPUT]
}

pub fn fixture_identity() -> u256 {
    *fixture_inputs()[IDENTITY_INPUT]
}

/// The account's SRC6 entry points: __validate__, __execute__ and is_valid_signature
pub fn src6(account: IAccountDispatcher) -> ISRC6Dispatcher {
    ISRC6Dispatcher { contract_address: account.contract_address }
}
