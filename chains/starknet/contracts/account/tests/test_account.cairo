use account::account::{
    Account, EXPIRY_MARGIN, IAccountDispatcher, IAccountDispatcherTrait, MAX_PROOF_AGE, NO_EXPIRY,
};
use account::proof_facts::message_hash;
use core::num::traits::Zero;
use openzeppelin_interfaces::accounts::{ISRC6Dispatcher, ISRC6DispatcherTrait};
use snforge_std::signature::stark_curve::{StarkCurveKeyPairImpl, StarkCurveSignerImpl};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, EventSpyAssertionsTrait, declare, spy_events,
    start_cheat_block_number_global, start_cheat_block_timestamp_global, start_cheat_caller_address,
    start_cheat_proof_facts, start_cheat_signature_global, start_cheat_transaction_hash_global,
    start_cheat_transaction_version_global, stop_cheat_proof_facts,
};
use starknet::{ContractAddress, SyscallResultTrait, VALIDATED};

const IDENTITY: felt252 = 'identity';
const LOGIN_CHECKER: ContractAddress = 'login checker'.try_into().unwrap();
const DEVICE_SECRET: felt252 = 0x1234567890abcdef;
const OTHER_SECRET: felt252 = 0xfedcba0987654321;
const TX_HASH: felt252 = 'tx hash';
// Not on the hour: validation would see this time rounded down to 1800000000
const NOW: u64 = 1800001800;
// The base block the test proof facts name, and a block soon after it
const BASE_BLOCK: u64 = 100;
const BLOCK: u64 = 150;

fn deploy() -> ContractAddress {
    start_cheat_block_timestamp_global(NOW);
    start_cheat_block_number_global(BLOCK);
    let (address, _) = declare("Account")
        .unwrap_syscall()
        .contract_class()
        .deploy(@array![IDENTITY, LOGIN_CHECKER.into()])
        .unwrap_syscall();
    // The protocol calls __validate__ and __execute__ with caller 0
    start_cheat_caller_address(address, Zero::zero());
    start_cheat_transaction_hash_global(TX_HASH);
    start_cheat_transaction_version_global(3);
    address
}

fn device_key(secret: felt252) -> felt252 {
    StarkCurveKeyPairImpl::from_secret_key(secret).public_key
}

/// [device_key, r, s] over the transaction hash
fn sign(secret: felt252) -> Array<felt252> {
    let key_pair = StarkCurveKeyPairImpl::from_secret_key(secret);
    let (r, s) = key_pair.sign(TX_HASH).unwrap();
    array![key_pair.public_key, r, s]
}

/// The login checker's message for this login, as the OS hashes it into the proof facts
fn login(from: ContractAddress, identity: felt252, device_key: felt252, expiry: u64) -> felt252 {
    message_hash(from, 0, array![identity, device_key, expiry.into()].span())
}

/// Proof facts as the virtual OS writes them, with made-up header values
fn facts(message_hashes: Span<felt252>) -> Span<felt252> {
    facts_with_count(message_hashes, message_hashes.len())
}

fn facts_with_count(message_hashes: Span<felt252>, count: u32) -> Span<felt252> {
    let mut facts = array![
        'PROOF2', 'VIRTUAL_SNOS', 0x1234, 'VIRTUAL_SNOS0', BASE_BLOCK.into(), 0xb10c, 0xc0f
    ];
    facts.append(count.into());
    facts.append_span(message_hashes);
    facts.span()
}

/// Makes the next __validate__ look like a login transaction: proof facts holding message,
/// signed by the device key, with the login's expiry appended
fn cheat_login_tx(account: ContractAddress, secret: felt252, expiry: u64, message: felt252) {
    let mut signature = sign(secret);
    signature.append(expiry.into());
    start_cheat_signature_global(signature.span());
    start_cheat_proof_facts(account, facts(array![0x99, message].span()));
}

/// A login transaction for DEVICE_SECRET's key and this account's identity, as proved
fn cheat_own_login_tx(account: ContractAddress, expiry: u64) {
    let message = login(LOGIN_CHECKER, IDENTITY, device_key(DEVICE_SECRET), expiry);
    cheat_login_tx(account, DEVICE_SECRET, expiry, message);
}

fn cheat_signed_tx(account: ContractAddress, secret: felt252) {
    stop_cheat_proof_facts(account);
    start_cheat_signature_global(sign(secret).span());
}

fn src6(account: ContractAddress) -> ISRC6Dispatcher {
    ISRC6Dispatcher { contract_address: account }
}

fn expiry_of(account: ContractAddress, secret: felt252) -> u64 {
    IAccountDispatcher { contract_address: account }.get_device_key_expiry(device_key(secret))
}

#[test]
fn a_proved_login_registers_the_device_key_then_the_key_signs_alone() {
    let account = deploy();
    let mut spy = spy_events();
    cheat_own_login_tx(account, 0);

    assert_eq!(src6(account).__validate__(array![]), VALIDATED);
    assert_eq!(expiry_of(account, DEVICE_SECRET), NO_EXPIRY);
    spy
        .assert_emitted(
            @array![
                (
                    account,
                    Account::Event::DeviceKeyRegistered(
                        Account::DeviceKeyRegistered {
                            device_key: device_key(DEVICE_SECRET), expiry: NO_EXPIRY,
                        },
                    ),
                ),
            ],
        );

    cheat_signed_tx(account, DEVICE_SECRET);
    assert_eq!(src6(account).__validate__(array![]), VALIDATED);
    assert_eq!(src6(account).is_valid_signature(TX_HASH, sign(DEVICE_SECRET)), VALIDATED);
}

#[test]
fn a_key_stops_working_one_hour_before_its_expiry() {
    let account = deploy();
    let expiry = NOW + 2 * EXPIRY_MARGIN;
    cheat_own_login_tx(account, expiry);
    src6(account).__validate__(array![]);
    assert_eq!(expiry_of(account, DEVICE_SECRET), expiry);

    start_cheat_block_timestamp_global(expiry - EXPIRY_MARGIN - 1);
    assert_eq!(src6(account).is_valid_signature(TX_HASH, sign(DEVICE_SECRET)), VALIDATED);
    start_cheat_block_timestamp_global(expiry - EXPIRY_MARGIN);
    assert_eq!(src6(account).is_valid_signature(TX_HASH, sign(DEVICE_SECRET)), 0);
}

#[test]
#[should_panic(expected: 'invalid device key')]
fn a_key_in_its_last_hour_cannot_send() {
    let account = deploy();
    let expiry = NOW + 2 * EXPIRY_MARGIN;
    cheat_own_login_tx(account, expiry);
    src6(account).__validate__(array![]);

    start_cheat_block_timestamp_global(expiry - EXPIRY_MARGIN);
    cheat_signed_tx(account, DEVICE_SECRET);
    src6(account).__validate__(array![]);
}

#[test]
#[should_panic(expected: 'login expired')]
fn a_login_already_expired_is_refused() {
    let account = deploy();
    cheat_own_login_tx(account, NOW);
    src6(account).__validate__(array![]);
}

#[test]
#[should_panic(expected: 'login expired')]
fn a_login_expiring_within_the_hour_is_refused() {
    let account = deploy();
    cheat_own_login_tx(account, NOW + EXPIRY_MARGIN);
    src6(account).__validate__(array![]);
}

#[test]
#[should_panic(expected: 'invalid proof facts')]
fn a_login_signature_without_a_proof_is_refused() {
    let account = deploy();
    cheat_own_login_tx(account, 0);
    stop_cheat_proof_facts(account);
    src6(account).__validate__(array![]);
}

#[test]
fn a_known_key_may_send_other_proof_facts() {
    let account = deploy();
    cheat_own_login_tx(account, 0);
    src6(account).__validate__(array![]);

    // Another SNIP-36 transaction: its facts hold no login, and its signature has no expiry
    start_cheat_signature_global(sign(DEVICE_SECRET).span());
    start_cheat_proof_facts(account, facts(array![0x99].span()));
    assert_eq!(src6(account).__validate__(array![]), VALIDATED);
}

#[test]
#[should_panic(expected: 'login not proved')]
fn a_login_for_another_identity_is_refused() {
    let account = deploy();
    cheat_login_tx(
        account, DEVICE_SECRET, 0, login(LOGIN_CHECKER, 'other', device_key(DEVICE_SECRET), 0),
    );
    src6(account).__validate__(array![]);
}

#[test]
#[should_panic(expected: 'login not proved')]
fn a_message_from_another_contract_is_refused() {
    let account = deploy();
    let other: ContractAddress = 'other checker'.try_into().unwrap();
    cheat_login_tx(account, DEVICE_SECRET, 0, login(other, IDENTITY, device_key(DEVICE_SECRET), 0));
    src6(account).__validate__(array![]);
}

#[test]
#[should_panic(expected: 'login not proved')]
fn a_proof_for_another_key_is_refused() {
    let account = deploy();
    // The proof names DEVICE_SECRET's key; the transaction is signed by another key
    cheat_login_tx(
        account, OTHER_SECRET, 0, login(LOGIN_CHECKER, IDENTITY, device_key(DEVICE_SECRET), 0),
    );
    src6(account).__validate__(array![]);
}

#[test]
#[should_panic(expected: 'login not proved')]
fn a_changed_expiry_is_refused() {
    let account = deploy();
    // Proved without expiry, sent claiming a one-hour expiry
    cheat_login_tx(
        account,
        DEVICE_SECRET,
        NOW + 3600,
        login(LOGIN_CHECKER, IDENTITY, device_key(DEVICE_SECRET), 0),
    );
    src6(account).__validate__(array![]);
}

#[test]
#[should_panic(expected: 'invalid signature')]
fn a_proof_with_a_forged_signature_is_refused() {
    let account = deploy();
    let key = device_key(DEVICE_SECRET);
    // The right key, signed by someone else: a copied proof with other calls
    let forged = sign(OTHER_SECRET);
    start_cheat_signature_global(array![key, *forged[1], *forged[2], 0].span());
    start_cheat_proof_facts(account, facts(array![login(LOGIN_CHECKER, IDENTITY, key, 0)].span()));
    src6(account).__validate__(array![]);
}

#[test]
#[should_panic(expected: 'device key already registered')]
fn a_login_cannot_register_twice() {
    let account = deploy();
    cheat_own_login_tx(account, 0);
    src6(account).__validate__(array![]);
    src6(account).__validate__(array![]);
}

#[test]
#[should_panic(expected: 'invalid caller')]
fn a_contract_cannot_call_validate() {
    let account = deploy();
    start_cheat_caller_address(account, 'some contract'.try_into().unwrap());
    cheat_own_login_tx(account, 0);
    src6(account).__validate__(array![]);
}

#[test]
#[should_panic(expected: 'invalid device key')]
fn an_unknown_key_cannot_send() {
    let account = deploy();
    cheat_signed_tx(account, DEVICE_SECRET);
    src6(account).__validate__(array![]);
}

#[test]
#[should_panic(expected: 'invalid proof facts')]
fn facts_with_a_wrong_message_count_are_refused() {
    let account = deploy();
    cheat_own_login_tx(account, 0);
    start_cheat_proof_facts(
        account,
        facts_with_count(
            array![login(LOGIN_CHECKER, IDENTITY, device_key(DEVICE_SECRET), 0)].span(), 3,
        ),
    );
    src6(account).__validate__(array![]);
}

#[test]
fn a_proof_up_to_the_maximum_age_is_accepted() {
    let account = deploy();
    start_cheat_block_number_global(BASE_BLOCK + MAX_PROOF_AGE);
    cheat_own_login_tx(account, 0);
    assert_eq!(src6(account).__validate__(array![]), VALIDATED);
}

#[test]
#[should_panic(expected: 'login proof too old')]
fn a_proof_past_the_maximum_age_is_refused() {
    let account = deploy();
    start_cheat_block_number_global(BASE_BLOCK + MAX_PROOF_AGE + 1);
    cheat_own_login_tx(account, 0);
    src6(account).__validate__(array![]);
}
