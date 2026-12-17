// Project
use account::account::{IAccountDispatcher, IAccountDispatcherTrait, PROOF_VALIDITY_BLOCKS};

// Core
use core::poseidon::poseidon_hash_span;

// Openzeppelin
use openzeppelin_interfaces::account::accounts::{
    IDeployableDispatcher, IDeployableDispatcherTrait, ISRC6Dispatcher, ISRC6DispatcherTrait,
    ISRC6_ID,
};
use openzeppelin_interfaces::introspection::{ISRC5Dispatcher, ISRC5DispatcherTrait};

// Foundry
use snforge_std::signature::stark_curve::{StarkCurveKeyPairImpl, StarkCurveSignerImpl};
use snforge_std::signature::{KeyPairTrait, SignerTrait};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, declare, start_cheat_block_number,
    start_cheat_block_timestamp, start_cheat_proof_facts, start_cheat_signature,
    start_cheat_transaction_hash,
};

// Starknet
use starknet::{ContractAddress, SyscallResultTrait};

const OWNER_SECRET: felt252 = 0x1;
const UNREGISTERED_SECRET: felt252 = 0x2;
const NEW_KEY: felt252 = 0x3;
const TX_HASH: felt252 = 0x1234;
const NOW: u64 = 1760000000;
const BLOCK: u64 = 5000;
const VALID_UNTIL: u64 = NOW + 3600;

fn public_key(secret: felt252) -> felt252 {
    KeyPairTrait::<felt252, felt252>::from_secret_key(secret).public_key
}

fn deploy_account() -> IAccountDispatcher {
    let account = declare("Account").unwrap_syscall().contract_class();
    let (address, _) = account.deploy(@array![public_key(OWNER_SECRET)]).unwrap_syscall();
    start_cheat_block_timestamp(address, NOW);
    start_cheat_block_number(address, BLOCK);
    IAccountDispatcher { contract_address: address }
}

// Fakes a proof in which sender approved key until valid_until
fn cheat_proof(account: ContractAddress, sender: ContractAddress, key: felt252, valid_until: u64) {
    let message_hash = poseidon_hash_span([sender.into(), 0, 2, key, valid_until.into()].span());
    let base_block: felt252 = (BLOCK - 10).into();
    let facts = [
        'PROOF2', 'VIRTUAL_SNOS', 'program hash', 'VIRTUAL_SNOS0', base_block, 'block hash',
        'config hash', 1, message_hash,
    ];
    start_cheat_proof_facts(account, facts.span());
}

// Fakes a transaction signed with signer_secret that names public_key as its signer
fn cheat_signature(account: ContractAddress, public_key: felt252, signer_secret: felt252) {
    let signer = KeyPairTrait::<felt252, felt252>::from_secret_key(signer_secret);
    let (r, s) = signer.sign(TX_HASH).unwrap();
    start_cheat_transaction_hash(account, TX_HASH);
    start_cheat_signature(account, array![public_key, r, s].span());
}

#[test]
fn test_register_key_with_a_valid_proof() {
    let account = deploy_account();

    // Proof sent by the account itself
    cheat_proof(account.contract_address, account.contract_address, NEW_KEY, VALID_UNTIL);

    // Register the key
    account.register_key(NEW_KEY, VALID_UNTIL);

    // Verify the key is live
    assert!(account.is_key(NEW_KEY));
}

#[test]
#[should_panic(expected: 'invalid proof')]
fn test_register_key_rejects_a_message_from_another_contract() {
    let account = deploy_account();

    // Proof sent by another contract
    let other_account = 'other account'.try_into().unwrap();
    cheat_proof(account.contract_address, other_account, NEW_KEY, VALID_UNTIL);

    // Register the key (should panic)
    account.register_key(NEW_KEY, VALID_UNTIL);
}

#[test]
#[should_panic(expected: 'invalid proof')]
fn test_register_key_rejects_a_longer_validity_than_proven() {
    let account = deploy_account();

    // Proof approves the key until VALID_UNTIL
    cheat_proof(account.contract_address, account.contract_address, NEW_KEY, VALID_UNTIL);

    // Register the key for one second longer (should panic)
    account.register_key(NEW_KEY, VALID_UNTIL + 1);
}

#[test]
#[should_panic(expected: 'proof expired')]
fn test_register_key_rejects_an_old_proof() {
    let account = deploy_account();
    cheat_proof(account.contract_address, account.contract_address, NEW_KEY, VALID_UNTIL);

    // Move one block past the proof's validity
    start_cheat_block_number(account.contract_address, BLOCK - 10 + PROOF_VALIDITY_BLOCKS + 1);

    // Register the key (should panic)
    account.register_key(NEW_KEY, VALID_UNTIL);
}

#[test]
fn test_registered_key_expires() {
    let account = deploy_account();

    // Register the key until VALID_UNTIL
    cheat_proof(account.contract_address, account.contract_address, NEW_KEY, VALID_UNTIL);
    account.register_key(NEW_KEY, VALID_UNTIL);

    // Verify the key is live one second before
    start_cheat_block_timestamp(account.contract_address, VALID_UNTIL - 1);
    assert!(account.is_key(NEW_KEY));

    // Verify the key has expired at VALID_UNTIL
    start_cheat_block_timestamp(account.contract_address, VALID_UNTIL);
    assert!(!account.is_key(NEW_KEY));
}

#[test]
fn test_account_declares_the_account_interface() {
    let account = deploy_account();

    // Verify wallets can detect a standard account
    let src5 = ISRC5Dispatcher { contract_address: account.contract_address };
    assert!(src5.supports_interface(ISRC6_ID));
}

#[test]
fn test_validate_accepts_a_registered_key() {
    let account = deploy_account();

    // Transaction signed by the owner key
    cheat_signature(account.contract_address, public_key(OWNER_SECRET), OWNER_SECRET);

    // Verify the account accepts it
    let result = ISRC6Dispatcher { contract_address: account.contract_address }
        .__validate__(array![]);
    assert_eq!(result, starknet::VALIDATED);
}

#[test]
#[should_panic(expected: 'invalid signature')]
fn test_validate_rejects_a_key_that_is_not_registered() {
    let account = deploy_account();

    // Transaction correctly signed, but by an unregistered key
    cheat_signature(account.contract_address, public_key(UNREGISTERED_SECRET), UNREGISTERED_SECRET);

    // Validate it (should panic)
    ISRC6Dispatcher { contract_address: account.contract_address }.__validate__(array![]);
}

#[test]
#[should_panic(expected: 'invalid signature')]
fn test_validate_rejects_a_signature_from_another_key() {
    let account = deploy_account();

    // Transaction names the owner key, but an unregistered key signed it
    cheat_signature(account.contract_address, public_key(OWNER_SECRET), UNREGISTERED_SECRET);

    // Validate it (should panic)
    ISRC6Dispatcher { contract_address: account.contract_address }.__validate__(array![]);
}

#[test]
fn test_validate_deploy_accepts_the_owner_key() {
    let account = deploy_account();

    // Deployment signed by the owner key
    cheat_signature(account.contract_address, public_key(OWNER_SECRET), OWNER_SECRET);

    // Verify the account accepts it
    let result = IDeployableDispatcher { contract_address: account.contract_address }
        .__validate_deploy__('class hash', 0, public_key(OWNER_SECRET));
    assert_eq!(result, starknet::VALIDATED);
}

#[test]
#[should_panic(expected: 'invalid signature')]
fn test_validate_deploy_rejects_a_key_that_is_not_registered() {
    let account = deploy_account();

    // Deployment correctly signed, but by an unregistered key
    cheat_signature(account.contract_address, public_key(UNREGISTERED_SECRET), UNREGISTERED_SECRET);

    // Validate it (should panic)
    IDeployableDispatcher { contract_address: account.contract_address }
        .__validate_deploy__('class hash', 0, public_key(OWNER_SECRET));
}
