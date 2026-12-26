// Core
use core::num::traits::Zero;

// Project
use login_checker::login_checker::{
    ADD_SESSION_KEY, ILoginCheckerDispatcher, ILoginCheckerDispatcherTrait,
};
use login_checker::token::provider_key_hash;

// Openzeppelin
use openzeppelin_interfaces::account::accounts::{ISRC6Dispatcher, ISRC6DispatcherTrait};

// Registry
use registry::registry::{IKeyRegistryDispatcher, IKeyRegistryDispatcherTrait};

// Foundry
use snforge_std::fs::{FileParser, FileTrait};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, MessageToL1, MessageToL1SpyAssertionsTrait,
    MessageToL1SpyTrait, declare, spy_messages_to_l1, start_cheat_block_timestamp,
    start_cheat_caller_address, start_cheat_resource_bounds, start_cheat_tip,
    start_cheat_transaction_version, test_address,
};

// Starknet
use starknet::account::Call;
use starknet::{ContractAddress, ResourcesBounds, SyscallResultTrait};

// Written by the test-data script, which computes each value with the sdk
#[derive(Drop, Serde)]
struct Login {
    // The signed part of the token of another user, without its signature
    other_user_signed: ByteArray,
    expires_at: u64,
    identity: felt252,
    provider_key_hash: felt252,
    arguments: Arguments,
}

#[derive(Drop, Serde)]
struct Arguments {
    signed: ByteArray,
    modulus: Span<felt252>,
    hint: Span<felt252>,
    salt: felt252,
    key_hash: felt252,
    valid_until: u64,
    randomness: felt252,
}

fn read_login() -> Login {
    FileParser::parse_txt(@FileTrait::new("tests/data/login.txt")).unwrap()
}

// The registry holds one key, the token is in its last second, and the transaction has no price
fn deploy_checker(login: @Login, provider_key_hash: felt252) -> ILoginCheckerDispatcher {
    let registry = declare("Registry").unwrap_syscall().contract_class();
    let (registry_address, _) = registry.deploy(@array![test_address().into()]).unwrap_syscall();
    IKeyRegistryDispatcher { contract_address: registry_address }.renew_key(provider_key_hash);

    let checker = declare("LoginChecker").unwrap_syscall().contract_class();
    let (address, _) = checker.deploy(@array![registry_address.into()]).unwrap_syscall();
    start_cheat_block_timestamp(address, *login.expires_at - 1);
    cheat_transaction(address, 3, 0, 0);
    ILoginCheckerDispatcher { contract_address: address }
}

fn prove_jwt(checker: ILoginCheckerDispatcher, arguments: Arguments) {
    let Arguments { signed, modulus, hint, salt, key_hash, valid_until, randomness } = arguments;
    checker.prove_jwt(signed, modulus, hint, salt, key_hash, valid_until, randomness);
}

fn login_note(login: @Login) -> MessageToL1 {
    let (key_hash, valid_until) = (*login.arguments.key_hash, *login.arguments.valid_until);
    MessageToL1 {
        to_address: 0.try_into().unwrap(),
        payload: array![*login.identity, ADD_SESSION_KEY, key_hash, valid_until.into()],
    }
}

// Fakes a transaction that the checker sends, in which only the L2 gas has a price
fn cheat_transaction(checker: ContractAddress, version: felt252, tip: u128, price: u128) {
    let bounds = |
        resource, max_price_per_unit,
    | ResourcesBounds { resource, max_amount: 1, max_price_per_unit };
    start_cheat_transaction_version(checker, version);
    start_cheat_tip(checker, tip);
    start_cheat_resource_bounds(
        checker, [bounds('L1_GAS', 0), bounds('L2_GAS', price), bounds('L1_DATA', 0)].span(),
    );
}

fn validate(checker: ILoginCheckerDispatcher, calls: Array<Call>) -> felt252 {
    ISRC6Dispatcher { contract_address: checker.contract_address }.__validate__(calls)
}

fn execute(checker: ILoginCheckerDispatcher, calls: Array<Call>) {
    ISRC6Dispatcher { contract_address: checker.contract_address }.__execute__(calls);
}

fn login_call(checker: ILoginCheckerDispatcher, login: Login) -> Call {
    let mut calldata = array![];
    login.arguments.serialize(ref calldata);
    Call {
        to: checker.contract_address, selector: selector!("prove_jwt"), calldata: calldata.span(),
    }
}

fn deploy_with_login() -> (ILoginCheckerDispatcher, Login) {
    let login = read_login();
    let checker = deploy_checker(@login, login.provider_key_hash);
    (checker, login)
}

#[test]
#[should_panic(expected: 'token expired')]
fn test_prove_jwt_rejects_an_expired_token() {
    let (checker, login) = deploy_with_login();

    // Move to the second the token expires
    start_cheat_block_timestamp(checker.contract_address, login.expires_at);

    // Log in (should panic)
    prove_jwt(checker, login.arguments);
}

#[test]
#[should_panic(expected: 'invalid nonce')]
fn test_prove_jwt_rejects_another_key_hash() {
    let (checker, login) = deploy_with_login();

    // The provider user approved another key (should panic)
    prove_jwt(checker, Arguments { key_hash: 'other key', ..login.arguments });
}

#[test]
#[should_panic(expected: 'invalid nonce')]
fn test_prove_jwt_rejects_another_expiry() {
    let (checker, login) = deploy_with_login();

    // The provider user approved the key for one second less (should panic)
    let valid_until = login.arguments.valid_until + 1;
    prove_jwt(checker, Arguments { valid_until, ..login.arguments });
}

#[test]
#[should_panic(expected: 'unknown provider key')]
fn test_prove_jwt_rejects_a_key_of_another_issuer() {
    let login = read_login();

    // The registry holds the right key, but for another issuer
    let checker = deploy_checker(@login, provider_key_hash(@"other", login.arguments.modulus));

    // Log in (should panic)
    prove_jwt(checker, login.arguments);
}

#[test]
#[should_panic(expected: 'invalid signature')]
fn test_prove_jwt_rejects_a_token_the_provider_did_not_sign() {
    let (checker, login) = deploy_with_login();

    // The token names another user, with the signature of the first one (should panic)
    prove_jwt(checker, Arguments { signed: login.other_user_signed, ..login.arguments });
}

#[test]
fn test_checker_runs_a_login_without_a_signature() {
    let (checker, login) = deploy_with_login();
    let note = login_note(@login);
    let calls = array![login_call(checker, login)];
    let mut spy = spy_messages_to_l1();

    // A proved run is sent by the network, at zero price
    start_cheat_caller_address(checker.contract_address, Zero::zero());

    // Verify the checker accepts it, then sends one login note, with the identity the sdk computed
    assert_eq!(validate(checker, calls.clone()), starknet::VALIDATED);
    execute(checker, calls);
    spy.assert_sent(@array![(checker.contract_address, note)]);
    assert_eq!(spy.get_messages().messages.len(), 1);
}

#[test]
#[should_panic(expected: 'invalid price')]
fn test_validate_rejects_a_price() {
    let (checker, login) = deploy_with_login();

    // Transaction sent on chain, which the checker would pay for
    cheat_transaction(checker.contract_address, 3, 0, 1);

    // Validate it (should panic)
    validate(checker, array![login_call(checker, login)]);
}

#[test]
#[should_panic(expected: 'invalid tip')]
fn test_validate_rejects_a_tip() {
    let (checker, login) = deploy_with_login();
    cheat_transaction(checker.contract_address, 3, 1, 0);

    // Validate it (should panic)
    validate(checker, array![login_call(checker, login)]);
}

#[test]
#[should_panic(expected: 'invalid tx version')]
fn test_validate_rejects_another_transaction_version() {
    let (checker, login) = deploy_with_login();

    // Older versions carry a fee that the price check does not see
    cheat_transaction(checker.contract_address, 1, 0, 0);

    // Validate it (should panic)
    validate(checker, array![login_call(checker, login)]);
}

#[test]
#[should_panic(expected: 'invalid call')]
fn test_validate_rejects_another_function() {
    let (checker, login) = deploy_with_login();

    // Call to another function of the checker (should panic)
    let call = login_call(checker, login);
    validate(checker, array![Call { selector: selector!("other"), ..call }]);
}

#[test]
#[should_panic(expected: 'invalid call')]
fn test_validate_rejects_another_contract() {
    let (checker, login) = deploy_with_login();

    // Call to a contract that only has the same function name (should panic)
    let call = login_call(checker, login);
    validate(checker, array![Call { to: test_address(), ..call }]);
}

#[test]
#[should_panic(expected: 'invalid call')]
fn test_validate_rejects_two_calls() {
    let (checker, login) = deploy_with_login();

    // Two logins in one run (should panic)
    let call = login_call(checker, login);
    validate(checker, array![call, call]);
}

#[test]
#[should_panic(expected: 'invalid caller')]
fn test_execute_rejects_a_call_from_another_contract() {
    let (checker, login) = deploy_with_login();

    // Execute from this test contract, with no transaction validated by the checker (should panic)
    execute(checker, array![login_call(checker, login)]);
}
