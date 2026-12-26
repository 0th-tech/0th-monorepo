// Project
use account::account::{
    IAccountDispatcher, IAccountDispatcherTrait, PROOF_VALIDITY_BLOCKS, SIGNATURE_VERSION,
    STARK_KEY,
};

// Core
use core::poseidon::poseidon_hash_span;

// Login checker
use login_checker::login_checker::ADD_SESSION_KEY;

// Openzeppelin
use openzeppelin_interfaces::account::accounts::{ISRC6Dispatcher, ISRC6DispatcherTrait, ISRC6_ID};
use openzeppelin_interfaces::introspection::{ISRC5Dispatcher, ISRC5DispatcherTrait};

// Foundry
use snforge_std::signature::stark_curve::{StarkCurveKeyPairImpl, StarkCurveSignerImpl};
use snforge_std::signature::{KeyPairTrait, SignerTrait};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, declare, start_cheat_block_number,
    start_cheat_block_timestamp, start_cheat_caller_address, start_cheat_proof_facts,
    start_cheat_signature, start_cheat_tip, start_cheat_transaction_hash,
    start_cheat_transaction_version,
};

// Starknet
use starknet::account::Call;
use starknet::{ContractAddress, SyscallResultTrait};

const IDENTITY: felt252 = 'provider user';
const SESSION_SECRET: felt252 = 0x1;
const OTHER_SECRET: felt252 = 0x2;
const TX_HASH: felt252 = 0x1234;
const NOW: u64 = 1760000000;
const BLOCK: u64 = 5000;
const VALID_UNTIL: u64 = NOW + 3600;

// OpenZeppelin's IDeployable takes a public key, and this constructor an identity and a checker
#[starknet::interface]
trait IDeployable<TContractState> {
    fn __validate_deploy__(
        self: @TContractState,
        class_hash: felt252,
        contract_address_salt: felt252,
        identity: felt252,
        login_checker: ContractAddress,
    ) -> felt252;
}

fn checker_address() -> ContractAddress {
    'login checker'.try_into().unwrap()
}

fn public_key(secret: felt252) -> felt252 {
    KeyPairTrait::<felt252, felt252>::from_secret_key(secret).public_key
}

fn key_hash(secret: felt252) -> felt252 {
    poseidon_hash_span([STARK_KEY, public_key(secret)].span())
}

fn deploy_account() -> IAccountDispatcher {
    let account = declare("Account").unwrap_syscall().contract_class();
    let (address, _) = account.deploy(@array![IDENTITY, checker_address().into()]).unwrap_syscall();
    start_cheat_block_timestamp(address, NOW);
    start_cheat_block_number(address, BLOCK);
    IAccountDispatcher { contract_address: address }
}

// Fakes a proof in which sender sent a login note
fn cheat_note(
    account: ContractAddress,
    sender: ContractAddress,
    identity: felt252,
    action: felt252,
    key_hash: felt252,
    valid_until: u64,
) {
    let note = [sender.into(), 0, 4, identity, action, key_hash, valid_until.into()];
    let base_block: felt252 = (BLOCK - 10).into();
    let facts = [
        'PROOF2', 'VIRTUAL_SNOS', 'program hash', 'VIRTUAL_SNOS0', base_block, 'block hash',
        'config hash', 1, poseidon_hash_span(note.span()),
    ];
    start_cheat_proof_facts(account, facts.span());
}

// Fakes a proof in which the login checker approved key_hash until valid_until
fn cheat_login(account: ContractAddress, key_hash: felt252, valid_until: u64) {
    cheat_note(account, checker_address(), IDENTITY, ADD_SESSION_KEY, key_hash, valid_until);
}

fn register(account: IAccountDispatcher, key_hash: felt252) {
    cheat_login(account.contract_address, key_hash, VALID_UNTIL);
    account.register_key(key_hash, VALID_UNTIL);
}

// Fakes a transaction signed with signer_secret that names public_key as its signer
fn cheat_signature(
    account: ContractAddress,
    version: felt252,
    key_type: felt252,
    public_key: felt252,
    signer_secret: felt252,
) {
    let signer = KeyPairTrait::<felt252, felt252>::from_secret_key(signer_secret);
    let (r, s) = signer.sign(TX_HASH).unwrap();
    start_cheat_transaction_hash(account, TX_HASH);
    start_cheat_signature(account, array![version, key_type, public_key, r, s].span());
}

fn cheat_stark_signature(account: ContractAddress, public_key: felt252, signer_secret: felt252) {
    cheat_signature(account, SIGNATURE_VERSION, STARK_KEY, public_key, signer_secret);
}

fn validate_deploy(account: IAccountDispatcher) -> felt252 {
    IDeployableDispatcher { contract_address: account.contract_address }
        .__validate_deploy__('class hash', 0, IDENTITY, checker_address())
}

fn validate(account: IAccountDispatcher, calls: Array<Call>) -> felt252 {
    ISRC6Dispatcher { contract_address: account.contract_address }.__validate__(calls)
}

fn execute(account: IAccountDispatcher, calls: Array<Call>) {
    ISRC6Dispatcher { contract_address: account.contract_address }.__execute__(calls);
}

fn is_valid_signature(
    account: IAccountDispatcher, public_key: felt252, signer_secret: felt252,
) -> felt252 {
    let signer = KeyPairTrait::<felt252, felt252>::from_secret_key(signer_secret);
    let (r, s) = signer.sign(TX_HASH).unwrap();
    ISRC6Dispatcher { contract_address: account.contract_address }
        .is_valid_signature(TX_HASH, array![SIGNATURE_VERSION, STARK_KEY, public_key, r, s])
}

fn login_call(account: IAccountDispatcher, key_hash: felt252) -> Call {
    Call {
        to: account.contract_address,
        selector: selector!("register_key"),
        calldata: [key_hash, VALID_UNTIL.into()].span(),
    }
}

#[test]
fn test_register_key_with_a_login_note() {
    let account = deploy_account();

    // Proof of a login note from the checker
    cheat_login(account.contract_address, key_hash(SESSION_SECRET), VALID_UNTIL);

    // Register the key
    account.register_key(key_hash(SESSION_SECRET), VALID_UNTIL);

    // Verify the key is live
    assert!(account.is_key(key_hash(SESSION_SECRET)));
}

#[test]
#[should_panic(expected: 'invalid proof')]
fn test_register_key_rejects_a_note_from_another_contract() {
    let account = deploy_account();

    // Note sent by another contract
    let other = 'other contract'.try_into().unwrap();
    cheat_note(
        account.contract_address,
        other,
        IDENTITY,
        ADD_SESSION_KEY,
        key_hash(SESSION_SECRET),
        VALID_UNTIL,
    );

    // Register the key (should panic)
    account.register_key(key_hash(SESSION_SECRET), VALID_UNTIL);
}

#[test]
#[should_panic(expected: 'invalid proof')]
fn test_register_key_rejects_a_note_for_another_identity() {
    let account = deploy_account();

    // Note names another provider user
    cheat_note(
        account.contract_address,
        checker_address(),
        'other user',
        ADD_SESSION_KEY,
        key_hash(SESSION_SECRET),
        VALID_UNTIL,
    );

    // Register the key (should panic)
    account.register_key(key_hash(SESSION_SECRET), VALID_UNTIL);
}

#[test]
#[should_panic(expected: 'invalid proof')]
fn test_register_key_rejects_a_note_for_another_action() {
    let account = deploy_account();

    // Note allows another action
    cheat_note(
        account.contract_address,
        checker_address(),
        IDENTITY,
        'other action',
        key_hash(SESSION_SECRET),
        VALID_UNTIL,
    );

    // Register the key (should panic)
    account.register_key(key_hash(SESSION_SECRET), VALID_UNTIL);
}

#[test]
#[should_panic(expected: 'invalid proof')]
fn test_register_key_rejects_a_longer_validity_than_proven() {
    let account = deploy_account();

    // Proof approves the key until VALID_UNTIL
    cheat_login(account.contract_address, key_hash(SESSION_SECRET), VALID_UNTIL);

    // Register the key for one second longer (should panic)
    account.register_key(key_hash(SESSION_SECRET), VALID_UNTIL + 1);
}

#[test]
#[should_panic(expected: 'proof expired')]
fn test_register_key_rejects_an_old_proof() {
    let account = deploy_account();
    cheat_login(account.contract_address, key_hash(SESSION_SECRET), VALID_UNTIL);

    // Move one block past the proof's validity
    start_cheat_block_number(account.contract_address, BLOCK - 10 + PROOF_VALIDITY_BLOCKS + 1);

    // Register the key (should panic)
    account.register_key(key_hash(SESSION_SECRET), VALID_UNTIL);
}

#[test]
#[should_panic(expected: 'invalid expiry')]
fn test_register_key_rejects_an_expiry_in_the_past() {
    let account = deploy_account();

    // Proof approves a key that expires now
    cheat_login(account.contract_address, key_hash(SESSION_SECRET), NOW);

    // Register the key (should panic)
    account.register_key(key_hash(SESSION_SECRET), NOW);
}

#[test]
fn test_registered_key_expires() {
    let account = deploy_account();
    register(account, key_hash(SESSION_SECRET));

    // Verify the key is live one second before VALID_UNTIL
    start_cheat_block_timestamp(account.contract_address, VALID_UNTIL - 1);
    assert!(account.is_key(key_hash(SESSION_SECRET)));

    // Verify the key has expired at VALID_UNTIL
    start_cheat_block_timestamp(account.contract_address, VALID_UNTIL);
    assert!(!account.is_key(key_hash(SESSION_SECRET)));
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
    register(account, key_hash(SESSION_SECRET));

    // Transaction signed by the session key
    cheat_stark_signature(account.contract_address, public_key(SESSION_SECRET), SESSION_SECRET);

    // Verify the account accepts it
    assert_eq!(validate(account, array![]), starknet::VALIDATED);
}

#[test]
#[should_panic(expected: 'invalid signature')]
fn test_validate_rejects_a_key_that_is_not_registered() {
    let account = deploy_account();

    // Transaction correctly signed, but by an unregistered key
    cheat_stark_signature(account.contract_address, public_key(OTHER_SECRET), OTHER_SECRET);

    // Validate it (should panic)
    validate(account, array![]);
}

#[test]
#[should_panic(expected: 'invalid signature')]
fn test_validate_rejects_a_signature_from_another_key() {
    let account = deploy_account();
    register(account, key_hash(SESSION_SECRET));

    // Transaction names the session key, but another key signed it
    cheat_stark_signature(account.contract_address, public_key(SESSION_SECRET), OTHER_SECRET);

    // Validate it (should panic)
    validate(account, array![]);
}

#[test]
#[should_panic(expected: 'invalid signature')]
fn test_validate_rejects_an_unknown_signature_version() {
    let account = deploy_account();
    register(account, key_hash(SESSION_SECRET));

    // Signature by the session key in another format version
    cheat_signature(
        account.contract_address, 2, STARK_KEY, public_key(SESSION_SECRET), SESSION_SECRET,
    );

    // Validate it (should panic)
    validate(account, array![]);
}

#[test]
#[should_panic(expected: 'invalid signature')]
fn test_validate_rejects_an_unknown_key_type() {
    let account = deploy_account();
    register(account, key_hash(SESSION_SECRET));

    // Signature by the session key that names another key type
    cheat_signature(
        account.contract_address, SIGNATURE_VERSION, 2, public_key(SESSION_SECRET), SESSION_SECRET,
    );

    // Validate it (should panic)
    validate(account, array![]);
}

#[test]
fn test_validate_with_a_login_accepts_the_new_key() {
    let account = deploy_account();

    // Login as first call, signed by the key it registers
    cheat_login(account.contract_address, key_hash(SESSION_SECRET), VALID_UNTIL);
    cheat_stark_signature(account.contract_address, public_key(SESSION_SECRET), SESSION_SECRET);

    // Verify the account accepts it and stores the key
    let calls = array![login_call(account, key_hash(SESSION_SECRET))];
    assert_eq!(validate(account, calls), starknet::VALIDATED);
    assert!(account.is_key(key_hash(SESSION_SECRET)));
}

#[test]
#[should_panic(expected: 'invalid signature')]
fn test_validate_with_a_login_rejects_another_key() {
    let account = deploy_account();

    // Login as first call, but signed by a key it does not register
    cheat_login(account.contract_address, key_hash(SESSION_SECRET), VALID_UNTIL);
    cheat_stark_signature(account.contract_address, public_key(OTHER_SECRET), OTHER_SECRET);

    // Validate it (should panic)
    validate(account, array![login_call(account, key_hash(SESSION_SECRET))]);
}

#[test]
#[should_panic(expected: 'invalid proof')]
fn test_validate_with_a_login_rejects_missing_facts() {
    let account = deploy_account();

    // Login as first call with no proof
    cheat_stark_signature(account.contract_address, public_key(SESSION_SECRET), SESSION_SECRET);

    // Validate it (should panic)
    validate(account, array![login_call(account, key_hash(SESSION_SECRET))]);
}

#[test]
fn test_is_valid_signature_accepts_only_a_live_key() {
    let account = deploy_account();
    register(account, key_hash(SESSION_SECRET));
    let session_key = public_key(SESSION_SECRET);

    // Verify the session key can sign a message
    assert_eq!(is_valid_signature(account, session_key, SESSION_SECRET), starknet::VALIDATED);

    // Verify a signature by another key is refused
    assert_eq!(is_valid_signature(account, session_key, OTHER_SECRET), 0);

    // Verify the session key is refused once it has expired
    start_cheat_block_timestamp(account.contract_address, VALID_UNTIL);
    assert_eq!(is_valid_signature(account, session_key, SESSION_SECRET), 0);
}

#[test]
#[should_panic(expected: 'invalid caller')]
fn test_execute_rejects_a_call_from_another_contract() {
    let account = deploy_account();

    // Execute from this test contract, with no transaction validated by the account (should panic)
    execute(account, array![]);
}

#[test]
#[should_panic(expected: 'invalid tx version')]
fn test_execute_rejects_an_old_transaction_version() {
    let account = deploy_account();

    // Called by the network, in a transaction version too old to be safe
    start_cheat_caller_address(account.contract_address, 0.try_into().unwrap());
    start_cheat_transaction_version(account.contract_address, 0);

    // Execute it (should panic)
    execute(account, array![]);
}

#[test]
fn test_execute_accepts_a_key_until_it_expires() {
    let account = deploy_account();
    register(account, key_hash(SESSION_SECRET));

    // Transaction signed by the session key, one second before VALID_UNTIL
    cheat_stark_signature(account.contract_address, public_key(SESSION_SECRET), SESSION_SECRET);
    start_cheat_caller_address(account.contract_address, 0.try_into().unwrap());
    start_cheat_block_timestamp(account.contract_address, VALID_UNTIL - 1);

    // Verify the account runs it
    execute(account, array![]);
}

#[test]
#[should_panic(expected: 'session expired')]
fn test_execute_rejects_an_expired_key() {
    let account = deploy_account();
    register(account, key_hash(SESSION_SECRET));

    // Transaction signed by the session key, at VALID_UNTIL
    cheat_stark_signature(account.contract_address, public_key(SESSION_SECRET), SESSION_SECRET);
    start_cheat_caller_address(account.contract_address, 0.try_into().unwrap());
    start_cheat_block_timestamp(account.contract_address, VALID_UNTIL);

    // Execute it (should panic)
    execute(account, array![]);
}

#[test]
fn test_execute_accepts_an_unsigned_fee_estimate() {
    let account = deploy_account();

    // A fee estimate has no signature and asks the network to skip __validate__
    start_cheat_signature(account.contract_address, array![].span());
    start_cheat_caller_address(account.contract_address, 0.try_into().unwrap());

    // Verify the account runs it
    execute(account, array![]);
}

#[test]
fn test_validate_deploy_accepts_no_tip_and_no_signature() {
    let account = deploy_account();

    // Verify anyone can create the account at the normal fee
    assert_eq!(validate_deploy(account), starknet::VALIDATED);
}

#[test]
#[should_panic(expected: 'invalid tip')]
fn test_validate_deploy_rejects_a_tip() {
    let account = deploy_account();

    // Creation with a tip, which the account would pay
    start_cheat_tip(account.contract_address, 1);

    // Validate it (should panic)
    validate_deploy(account);
}

#[test]
#[should_panic(expected: 'invalid signature')]
fn test_validate_deploy_rejects_a_signature() {
    let account = deploy_account();

    // Creation with a signature, which makes the fee larger
    start_cheat_signature(account.contract_address, array!['extra data'].span());

    // Validate it (should panic)
    validate_deploy(account);
}
